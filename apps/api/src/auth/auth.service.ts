import { HttpStatus, Injectable } from '@nestjs/common'
import argon2 from 'argon2'
import type { AuthTokens, LoginInput, RegisterInput, SessionUser } from '@hanedan/shared'
import { PrismaService } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { AppException, Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { TokenService } from './token.service.js'
import { LoginAttemptsService } from './login-attempts.service.js'

// OWASP önerisi: argon2id, 19 MiB bellek, 2 tur
const HASH_OPTIONS = { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 } as const

type DbUser = { id: string; email: string; role: SessionUser['role']; createdAt: Date }

export function toSessionUser(u: DbUser): SessionUser {
  return { id: u.id, email: u.email, role: u.role, createdAt: u.createdAt.toISOString() }
}

@Injectable()
export class AuthService {
  /** Kullanıcı yokken de aynı sürede yanıt vermek için kullanılan sahte özet. */
  private dummyHash: Promise<string>

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokenService,
    private readonly attempts: LoginAttemptsService,
    private readonly audit: AuditService,
  ) {
    this.dummyHash = argon2.hash('hanedan-zamanlama-dengeleyici', HASH_OPTIONS)
  }

  async register(input: RegisterInput, client: ClientInfo) {
    const exists = await this.prisma.user.findUnique({ where: { email: input.email }, select: { id: true } })
    if (exists) throw Errors.conflict('EMAIL_TAKEN', 'Bu e-posta adresiyle kayıtlı bir hesap zaten var.')
    const passwordHash = await argon2.hash(input.password, HASH_OPTIONS)
    try {
      return await this.prisma.$transaction(async (tx) => {
        const user = await tx.user.create({ data: { email: input.email, passwordHash, lastLoginAt: new Date() } })
        const tokens = await this.openSession(tx, user, client)
        await this.audit.write({ actorUserId: user.id, action: 'auth.register', targetType: 'user', targetId: user.id, client }, tx)
        return { user: toSessionUser(user), tokens }
      })
    } catch (e) {
      if (isUniqueViolation(e, 'email')) throw Errors.conflict('EMAIL_TAKEN', 'Bu e-posta adresiyle kayıtlı bir hesap zaten var.')
      throw e
    }
  }

  async login(input: LoginInput, client: ClientInfo) {
    await this.attempts.assertAllowed(input.email, client.ip)
    const user = await this.prisma.user.findUnique({ where: { email: input.email } })
    const ok = user ? await argon2.verify(user.passwordHash, input.password) : (await argon2.verify(await this.dummyHash, input.password), false)
    if (!user || !ok) {
      await this.attempts.recordFailure(input.email, client.ip)
      await this.audit.write({ actorUserId: user?.id ?? null, action: 'auth.login_failed', client, meta: { email: input.email } })
      throw new AppException(HttpStatus.UNAUTHORIZED, 'INVALID_CREDENTIALS', 'E-posta veya şifre hatalı.')
    }
    if (user.status === 'BANNED') throw Errors.forbidden('Hesabınız oyundan uzaklaştırılmış.')
    if (user.status === 'SUSPENDED') throw Errors.forbidden('Hesabınız geçici olarak askıya alınmış.')
    await this.attempts.reset(input.email, client.ip)

    // Parametreler değiştiyse şifre özetini güncelle
    const rehash = argon2.needsRehash(user.passwordHash, HASH_OPTIONS) ? await argon2.hash(input.password, HASH_OPTIONS) : null
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date(), ...(rehash ? { passwordHash: rehash } : {}) },
      })
      const tokens = await this.openSession(tx, updated, client)
      await this.audit.write({ actorUserId: user.id, action: 'auth.login', targetType: 'user', targetId: user.id, client }, tx)
      return { user: toSessionUser(updated), tokens }
    })
  }

  /**
   * Yenileme token'ı döndürme (rotation). Kullanılmış bir token yeniden gelirse token çalınmış
   * kabul edilir ve aynı oturum ailesindeki tüm oturumlar iptal edilir.
   */
  async refresh(refreshToken: string, client: ClientInfo): Promise<AuthTokens> {
    const hash = TokenService.hash(refreshToken)
    const session = await this.prisma.session.findUnique({ where: { tokenHash: hash }, include: { user: true } })
    if (!session) throw Errors.unauthorized()

    if (session.revokedAt) {
      if (session.revokeReason === 'rotated') {
        await this.prisma.session.updateMany({
          where: { familyId: session.familyId, revokedAt: null },
          data: { revokedAt: new Date(), revokeReason: 'reuse_detected' },
        })
        await this.audit.write({
          actorUserId: session.userId,
          action: 'auth.refresh_reuse_detected',
          targetType: 'session_family',
          targetId: session.familyId,
          client,
        })
        throw new AppException(HttpStatus.UNAUTHORIZED, 'TOKEN_REUSED', 'Güvenlik nedeniyle oturumunuz kapatıldı. Lütfen yeniden giriş yapın.')
      }
      throw Errors.unauthorized()
    }
    if (session.expiresAt < new Date()) throw Errors.unauthorized()
    if (session.user.status !== 'ACTIVE') throw Errors.forbidden('Hesabınız erişime kapalı.')

    return this.prisma.$transaction(async (tx) => {
      // Koşullu güncelleme: eşzamanlı iki yenileme isteğinden yalnızca biri kazanır
      const won = await tx.session.updateMany({
        where: { id: session.id, revokedAt: null },
        data: { revokedAt: new Date(), revokeReason: 'rotated', lastUsedAt: new Date() },
      })
      if (won.count !== 1) throw Errors.unauthorized()
      const { token, hash: newHash } = this.tokens.newRefreshToken()
      const next = await tx.session.create({
        data: {
          userId: session.userId,
          familyId: session.familyId,
          tokenHash: newHash,
          expiresAt: this.tokens.refreshExpiry(),
          userAgent: client.userAgent,
          ip: client.ip,
        },
      })
      await tx.session.update({ where: { id: session.id }, data: { replacedById: next.id } })
      return this.tokens.issue({ sub: session.userId, sid: next.id, role: session.user.role }, token)
    })
  }

  async logout(userId: string, sessionId: string, client: ClientInfo) {
    await this.revokeFamilyOf(userId, sessionId, 'logout')
    await this.audit.write({ actorUserId: userId, action: 'auth.logout', targetType: 'session', targetId: sessionId, client })
  }

  async logoutAll(userId: string, client: ClientInfo) {
    const r = await this.prisma.session.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: 'logout_all' },
    })
    await this.audit.write({ actorUserId: userId, action: 'auth.logout_all', targetType: 'user', targetId: userId, client, meta: { count: r.count } })
    return r.count
  }

  /** Etkin oturumlar: her aile için en güncel, iptal edilmemiş oturum. */
  async listSessions(userId: string, currentSessionId: string) {
    const rows = await this.prisma.session.findMany({
      where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    })
    const current = await this.prisma.session.findUnique({ where: { id: currentSessionId }, select: { familyId: true } })
    return rows.map((s) => ({
      id: s.id,
      current: s.familyId === current?.familyId,
      userAgent: s.userAgent,
      ip: s.ip,
      createdAt: s.createdAt.toISOString(),
      lastUsedAt: (s.lastUsedAt ?? s.createdAt).toISOString(),
    }))
  }

  async revokeSession(userId: string, sessionId: string, client: ClientInfo) {
    const s = await this.prisma.session.findFirst({ where: { id: sessionId, userId } })
    if (!s) throw Errors.notFound('Oturum bulunamadı.')
    await this.revokeFamilyOf(userId, sessionId, 'revoked_by_user')
    await this.audit.write({ actorUserId: userId, action: 'auth.session_revoked', targetType: 'session', targetId: sessionId, client })
  }

  private async revokeFamilyOf(userId: string, sessionId: string, reason: string) {
    const s = await this.prisma.session.findFirst({ where: { id: sessionId, userId }, select: { familyId: true } })
    if (!s) return
    await this.prisma.session.updateMany({
      where: { familyId: s.familyId, revokedAt: null },
      data: { revokedAt: new Date(), revokeReason: reason },
    })
  }

  private async openSession(
    tx: Parameters<Parameters<PrismaService['$transaction']>[0]>[0],
    user: DbUser,
    client: ClientInfo,
  ) {
    const { token, hash } = this.tokens.newRefreshToken()
    const familyId = crypto.randomUUID()
    const session = await tx.session.create({
      data: { userId: user.id, familyId, tokenHash: hash, expiresAt: this.tokens.refreshExpiry(), userAgent: client.userAgent, ip: client.ip },
    })
    return this.tokens.issue({ sub: user.id, sid: session.id, role: user.role }, token)
  }
}
