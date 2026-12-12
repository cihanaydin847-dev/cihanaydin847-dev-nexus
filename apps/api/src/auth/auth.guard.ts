import { type CanActivate, type ExecutionContext, Injectable } from '@nestjs/common'
import { Reflector } from '@nestjs/core'
import { ROLES, type Role } from '@hanedan/shared'
import { IS_PUBLIC, ROLES_KEY } from '../common/decorators.js'
import { Errors } from '../common/app-exception.js'
import type { AppRequest } from '../common/request.js'
import { PrismaService } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { TokenService } from './token.service.js'

/**
 * Her korumalı istekte:
 *  1) Erişim token'ının imzası, süresi, yayıncısı doğrulanır.
 *  2) Oturum veritabanında hâlâ geçerli mi (çıkış yapılmış/iptal edilmiş mi) bakılır.
 *  3) Hesap durumu ve güncel rol veritabanından okunur (rol değişikliği anında etkili olur).
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokenService,
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
  ) {}

  async canActivate(ctx: ExecutionContext) {
    const handlers = [ctx.getHandler(), ctx.getClass()]
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, handlers)) return true

    const req = ctx.switchToHttp().getRequest<AppRequest>()
    const header = req.headers.authorization
    if (!header?.startsWith('Bearer ')) throw Errors.unauthorized('Bu işlem için giriş yapmalısınız.')
    let payload
    try {
      payload = await this.tokens.verifyAccess(header.slice(7))
    } catch {
      throw Errors.unauthorized()
    }
    const session = await this.prisma.session.findUnique({
      where: { id: payload.sid },
      select: { userId: true, revokedAt: true, expiresAt: true, user: { select: { status: true, role: true, email: true } } },
    })
    if (!session || session.userId !== payload.sub || session.revokedAt || session.expiresAt < new Date()) {
      throw Errors.unauthorized()
    }
    if (session.user.status === 'BANNED') throw Errors.forbidden('Hesabınız oyundan uzaklaştırılmış.')
    if (session.user.status === 'SUSPENDED') throw Errors.forbidden('Hesabınız geçici olarak askıya alınmış.')

    req.auth = { userId: payload.sub, sessionId: payload.sid, role: session.user.role, email: session.user.email }

    const minRole = this.reflector.getAllAndOverride<Role | undefined>(ROLES_KEY, handlers)
    if (minRole && ROLES.indexOf(session.user.role) < ROLES.indexOf(minRole)) throw Errors.forbidden()

    // Son görülme: oyuncu başına dakikada en fazla bir yazma
    const touched = await this.redis.set(`seen:${payload.sub}`, '1', 'EX', 60, 'NX').catch(() => null)
    if (touched) {
      void this.prisma.playerProfile.updateMany({ where: { userId: payload.sub }, data: { lastSeenAt: new Date() } }).catch(() => {})
    }
    return true
  }
}
