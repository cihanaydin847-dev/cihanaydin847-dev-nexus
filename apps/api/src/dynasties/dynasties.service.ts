import { HttpStatus, Injectable } from '@nestjs/common'
import {
  DYNASTY_FOUNDING_FEE,
  DYNASTY_INVITE_TTL_DAYS,
  DYNASTY_MAX_MEMBERS,
  DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT,
  DYNASTY_REJOIN_COOLDOWN_HOURS,
  DYNASTY_ROLE_INFO,
  DYNASTY_ROLE_PERMISSIONS,
  JOIN_POLICY_INFO,
  LOYALTY_PENALTY_LEAVE,
  LOYALTY_PENALTY_TRANSFER,
  dynastyCan,
  formatAkce,
  outranks,
  type DynastyApplicationDto,
  type DynastyDetailDto,
  type DynastyHistoryDto,
  type DynastyInviteDto,
  type DynastyMemberDto,
  type DynastyPermission,
  type DynastyRole,
  type DynastySummaryDto,
  type MembershipHistoryDto,
  type MyDynastyDto,
  type MyMembershipDto,
  type FoundDynastyInput,
  type UpdateDynastyInput,
  type InviteInput,
  type DepositInput,
  type PayoutInput,
  type LedgerLineDto,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { AppException, Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import { isReservedUsername, usernameKey } from '../common/turkish.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { PlayersService } from '../players/players.service.js'
import { PayrollService } from '../careers/payroll.service.js'
import type { Dynasty, DynastyMember, PlayerProfile } from '../generated/prisma/client.js'

type ActiveMember = DynastyMember & { player: PlayerProfile }

const conflict = Errors.conflict
const unprocessable = (code: string, message: string) => new AppException(HttpStatus.UNPROCESSABLE_ENTITY, code, message)
const roleName = (r: DynastyRole) => DYNASTY_ROLE_INFO[r].name
const rankOf = (r: DynastyRole) => DYNASTY_ROLE_INFO[r].rank

/** Hanedan adı anahtarı: Türkçe küçük harf, tek boşluk. */
export function dynastyNameKey(name: string) {
  return usernameKey(name).replace(/\s+/g, ' ')
}

/**
 * HANEDAN SİSTEMİ — tüm kurallar burada, sunucu tarafında uygulanır.
 *
 * Eşzamanlılık: üyelik değiştiren her işlem önce ilgili oyuncu(lar)ın danışma kilidini, sonra hanedan
 * satır(lar)ını kimlik sırasına göre kilitler (FOR UPDATE). Böylece aynı oyuncu iki hanedana aynı anda
 * giremez, kontenjan ve görev sınırları yarış koşuluyla aşılamaz. Veritabanındaki kısmi benzersiz
 * indeksler (tek etkin üyelik, tek reis) son savunma hattıdır.
 */
@Injectable()
export class DynastiesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
    private readonly payroll: PayrollService,
  ) {}

  // ---------------------------------------------------------------------------
  // Kilit ve yetki yardımcıları
  // ---------------------------------------------------------------------------

  private async lockPlayers(tx: Tx, ...ids: string[]) {
    for (const id of [...new Set(ids)].sort()) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:player:' + id}))`
    }
  }

  private async lockDynasties(tx: Tx, ...ids: string[]) {
    const out = new Map<string, Dynasty>()
    for (const id of [...new Set(ids)].sort()) {
      await tx.$queryRaw`SELECT id FROM dynasties WHERE id = ${id}::uuid FOR UPDATE`
      const d = await tx.dynasty.findUnique({ where: { id } })
      if (!d) throw Errors.notFound('Hanedan bulunamadı.')
      out.set(id, d)
    }
    return out
  }

  private async lockActiveDynasty(tx: Tx, id: string) {
    const d = (await this.lockDynasties(tx, id)).get(id)!
    if (d.status !== 'ACTIVE') throw conflict('DYNASTY_DISSOLVED', 'Bu hanedan dağılmış.')
    return d
  }

  private activeMembership(tx: Tx | PrismaService, profileId: string) {
    return tx.dynastyMember.findFirst({ where: { playerId: profileId, leftAt: null }, include: { player: true } })
  }

  private async requireMember(tx: Tx | PrismaService, dynastyId: string, profileId: string): Promise<ActiveMember> {
    const m = await tx.dynastyMember.findFirst({ where: { dynastyId, playerId: profileId, leftAt: null }, include: { player: true } })
    if (!m) throw Errors.forbidden('Bu hanedanın üyesi değilsiniz.')
    return m
  }

  private requirePerm(m: { role: DynastyRole }, perm: DynastyPermission) {
    if (!dynastyCan(m.role, perm)) throw Errors.forbidden(`Bu işlem için yetkiniz yok (${roleName(m.role)}).`)
  }

  private async memberCount(tx: Tx, dynastyId: string) {
    return tx.dynastyMember.count({ where: { dynastyId, leftAt: null } })
  }

  /** Görev kontenjanı (ör. tek Konsül, en fazla 5 Sancak Beyi). */
  private async assertRoleSlot(tx: Tx, dynastyId: string, role: DynastyRole, exceptProfileId?: string) {
    if (role === 'MEMBER') return
    const n = await tx.dynastyMember.count({
      where: { dynastyId, role, leftAt: null, ...(exceptProfileId ? { playerId: { not: exceptProfileId } } : {}) },
    })
    if (n >= DYNASTY_ROLE_INFO[role].max) {
      throw conflict('ROLE_TAKEN', `${roleName(role)} görevi dolu (en fazla ${DYNASTY_ROLE_INFO[role].max}).`)
    }
  }

  private async cooldownUntil(db: Tx | PrismaService, profileId: string) {
    const last = await db.dynastyMember.findFirst({
      where: { playerId: profileId, leaveReason: 'LEFT' },
      orderBy: { leftAt: 'desc' },
      select: { leftAt: true },
    })
    if (!last?.leftAt) return null
    const until = new Date(last.leftAt.getTime() + DYNASTY_REJOIN_COOLDOWN_HOURS * 3_600_000)
    return until > new Date() ? until : null
  }

  private async treasuryAccount(db: Tx | PrismaService, dynastyId: string) {
    const a = await db.account.findUnique({ where: { dynastyId_kind: { dynastyId, kind: 'MAIN' } } })
    if (!a) throw new Error(`Hanedan kasası yok: ${dynastyId}`)
    return a
  }

  /** Reis dışındaki yetkilinin son 24 saatte kasadan çıkardığı toplam (ödemeler + davet primleri). */
  private async spentLast24h(db: Tx | PrismaService, treasuryId: string, userId: string) {
    const since = new Date(Date.now() - 86_400_000)
    const rows = await db.ledgerEntry.findMany({
      where: {
        accountId: treasuryId,
        amount: { lt: 0 },
        createdAt: { gte: since },
        transaction: { initiatedByUserId: userId, type: { in: ['DYNASTY_PAYOUT', 'DYNASTY_BONUS'] } },
      },
      select: { amount: true },
    })
    return rows.reduce((a, r) => a - r.amount, 0n)
  }

  private async notifyOfficers(tx: Tx, dynastyId: string, perm: DynastyPermission, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }, exceptProfileId?: string) {
    const roles = (Object.keys(DYNASTY_ROLE_PERMISSIONS) as DynastyRole[]).filter((r) => dynastyCan(r, perm))
    const officers = await tx.dynastyMember.findMany({
      where: { dynastyId, leftAt: null, role: { in: roles }, ...(exceptProfileId ? { playerId: { not: exceptProfileId } } : {}) },
      select: { player: { select: { userId: true } } },
    })
    for (const o of officers) await this.notifications.notify({ userId: o.player.userId, ...n }, tx)
  }

  private async history(tx: Tx, dynastyId: string, actor: PlayerProfile | null, kind: string, title: string, body = '', opts: { public?: boolean; importance?: 1 | 2 | 3; data?: Record<string, unknown> } = {}) {
    const season = await this.seasons.current()
    await this.world.record(
      { kind, title, body, dynastyId, actorProfileId: actor?.id ?? null, seasonId: season.id, isPublic: opts.public ?? false, importance: opts.importance ?? 1, data: opts.data },
      tx,
    )
  }

  /** Üyeliği başlatır (kontenjan ve görev sınırı kilit altında denetlenir). */
  private async addMember(tx: Tx, dynasty: Dynasty, player: PlayerProfile, role: DynastyRole, via: 'INVITE' | 'APPLICATION' | 'OPEN' | 'TRANSFER') {
    if ((await this.memberCount(tx, dynasty.id)) >= DYNASTY_MAX_MEMBERS) {
      throw conflict('DYNASTY_FULL', `Hanedan dolu (en fazla ${DYNASTY_MAX_MEMBERS} üye).`)
    }
    await this.assertRoleSlot(tx, dynasty.id, role)
    try {
      await tx.dynastyMember.create({ data: { dynastyId: dynasty.id, playerId: player.id, role, joinedVia: via } })
    } catch (e) {
      if (isUniqueViolation(e)) throw conflict('ALREADY_IN_DYNASTY', 'Zaten bir hanedanın üyesisiniz.')
      throw e
    }
    // Katılan oyuncunun bekleyen diğer başvuruları geçersiz olur
    await tx.dynastyApplication.updateMany({ where: { applicantId: player.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } })
    await tx.dynastyInvite.updateMany({ where: { dynastyId: dynasty.id, inviteeId: player.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } })
  }

  // ---------------------------------------------------------------------------
  // Hanedan kurma
  // ---------------------------------------------------------------------------

  async nameAvailable(name: string) {
    const key = dynastyNameKey(name)
    if (isReservedUsername(key.replace(/[\s'-]/g, ''))) return { available: false, reason: 'Bu ad sisteme ayrılmış.' }
    const taken = await this.prisma.dynasty.count({ where: { nameKey: key } })
    return taken ? { available: false, reason: 'Bu adda bir hanedan var ya da tarihte kayıtlı.' } : { available: true }
  }

  async found(userId: string, input: Required<FoundDynastyInput>, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const key = dynastyNameKey(input.name)
    if (isReservedUsername(key.replace(/[\s'-]/g, ''))) throw conflict('NAME_RESERVED', 'Bu ad sisteme ayrılmış.')
    const season = await this.seasons.current()
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lockPlayers(tx, actor.id)
        if (await this.activeMembership(tx, actor.id)) throw conflict('ALREADY_IN_DYNASTY', 'Hanedan kurmak için önce mevcut hanedanınızdan ayrılmalısınız.')
        const d = await tx.dynasty.create({
          data: { name: input.name, nameKey: key, emblem: input.emblem, motto: input.motto, joinPolicy: input.joinPolicy, founderProfileId: actor.id, foundedSeasonId: season.id },
        })
        await tx.account.create({ data: { ownerType: 'DYNASTY', kind: 'MAIN', dynastyId: d.id, name: `${d.name} — Hanedan Kasası` } })
        await tx.dynastyMember.create({ data: { dynastyId: d.id, playerId: actor.id, role: 'HEAD', joinedVia: 'FOUNDER' } })
        await tx.dynastyApplication.updateMany({ where: { applicantId: actor.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } })
        const main = await this.ledger.mainAccount(actor.id)
        const mint = await this.ledger.systemAccountId(tx, 'MINT')
        try {
          await this.ledger.post(tx, {
            type: 'DYNASTY_FOUNDING_FEE',
            idempotencyKey: `dynasty-founding:${d.id}`,
            description: `${d.name} kuruluş harcı`,
            initiatedByUserId: userId,
            lines: [
              { accountId: main.id, amount: -BigInt(DYNASTY_FOUNDING_FEE) },
              { accountId: mint, amount: BigInt(DYNASTY_FOUNDING_FEE) },
            ],
          })
        } catch (e) {
          if (e instanceof AppException && e.code === 'INSUFFICIENT_FUNDS') {
            throw unprocessable('INSUFFICIENT_FUNDS', `Hanedan kurmak için ${formatAkce(DYNASTY_FOUNDING_FEE)} kuruluş harcı gerekiyor; bakiyeniz yetersiz.`)
          }
          throw e
        }
        await this.history(tx, d.id, actor, 'dynasty.founded', `${d.name} kuruldu`, `${actor.username} yeni bir hanedan kurdu${d.motto ? `: “${d.motto}”` : '.'}`, { public: true, importance: 2 })
        await this.audit.write({ actorUserId: userId, action: 'dynasty.found', targetType: 'dynasty', targetId: d.id, client, meta: { name: d.name, fee: DYNASTY_FOUNDING_FEE } }, tx)
      })
    } catch (e) {
      if (isUniqueViolation(e, 'name_key') || isUniqueViolation(e, 'nameKey')) throw conflict('NAME_TAKEN', 'Bu adda bir hanedan var ya da tarihte kayıtlı.')
      throw e
    }
    return this.mine(userId)
  }

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  async list(q: { limit: number; offset: number; q?: string }): Promise<DynastySummaryDto[]> {
    const where = { status: 'ACTIVE' as const, ...(q.q ? { nameKey: { contains: dynastyNameKey(q.q) } } : {}) }
    const rows = await this.prisma.dynasty.findMany({
      where,
      orderBy: [{ prestige: 'desc' }, { foundedAt: 'asc' }],
      skip: q.offset,
      take: q.limit,
      include: {
        _count: { select: { members: { where: { leftAt: null } } } },
        members: { where: { leftAt: null, role: 'HEAD' }, select: { player: { select: { id: true, username: true } } } },
      },
    })
    return rows.map((d) => ({
      id: d.id,
      name: d.name,
      emblem: d.emblem,
      motto: d.motto,
      joinPolicy: d.joinPolicy,
      memberCount: d._count.members,
      prestige: d.prestige,
      head: d.members[0]?.player ?? null,
      foundedAt: d.foundedAt.toISOString(),
    }))
  }

  async detail(id: string): Promise<DynastyDetailDto> {
    const d = await this.prisma.dynasty.findUnique({
      where: { id },
      include: {
        founder: { select: { id: true, username: true } },
        members: { where: { leftAt: null }, include: { player: { select: { id: true, username: true, avatar: true, lastSeenAt: true } } } },
      },
    })
    if (!d) throw Errors.notFound('Hanedan bulunamadı.')
    const members: DynastyMemberDto[] = d.members
      .map((m) => ({ profileId: m.player.id, username: m.player.username, avatar: m.player.avatar, role: m.role, joinedAt: m.joinedAt.toISOString(), lastSeenAt: m.player.lastSeenAt.toISOString() }))
      .sort((a, b) => rankOf(a.role) - rankOf(b.role) || a.joinedAt.localeCompare(b.joinedAt))
    const head = members.find((m) => m.role === 'HEAD')
    return {
      id: d.id,
      name: d.name,
      emblem: d.emblem,
      motto: d.motto,
      description: d.description,
      charter: d.charter,
      joinPolicy: d.joinPolicy,
      status: d.status,
      memberCount: members.length,
      prestige: d.prestige,
      head: head ? { id: head.profileId, username: head.username } : null,
      founder: d.founder,
      foundedAt: d.foundedAt.toISOString(),
      members,
    }
  }

  private async expireStaleInvites() {
    await this.prisma.dynastyInvite.updateMany({ where: { status: 'PENDING', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } })
  }

  async mine(userId: string): Promise<MyDynastyDto> {
    const actor = await this.players.requireProfile(userId)
    await this.expireStaleInvites()
    const m = await this.activeMembership(this.prisma, actor.id)
    let membership: MyMembershipDto | null = null
    let dynasty: DynastyDetailDto | null = null
    if (m) {
      dynasty = await this.detail(m.dynastyId)
      const treasury = await this.treasuryAccount(this.prisma, m.dynastyId)
      let allowance: string | null = null
      if (m.role !== 'HEAD' && dynastyCan(m.role, 'TREASURY_PAYOUT')) {
        const spent = await this.spentLast24h(this.prisma, treasury.id, userId)
        const left = BigInt(DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT) - spent
        allowance = (left > 0n ? left : 0n).toString()
      }
      membership = {
        role: m.role,
        joinedAt: m.joinedAt.toISOString(),
        permissions: [...DYNASTY_ROLE_PERMISSIONS[m.role]],
        treasury: { accountNumber: treasury.number, balance: treasury.balance.toString() },
        payoutAllowanceLeft: allowance,
        pendingApplications: dynastyCan(m.role, 'MANAGE_APPLICATIONS')
          ? await this.prisma.dynastyApplication.count({ where: { dynastyId: m.dynastyId, status: 'PENDING' } })
          : 0,
      }
    }
    const [invites, applications, cooldown] = await Promise.all([
      this.prisma.dynastyInvite.findMany({ where: { inviteeId: actor.id, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, include: inviteInclude }),
      this.prisma.dynastyApplication.findMany({ where: { applicantId: actor.id, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, include: applicationInclude }),
      this.cooldownUntil(this.prisma, actor.id),
    ])
    return {
      dynasty,
      membership,
      invites: invites.map((i) => inviteDto(i, !!m && m.dynastyId !== i.dynastyId)),
      applications: applications.map(applicationDto),
      cooldownUntil: cooldown?.toISOString() ?? null,
      foundingFee: DYNASTY_FOUNDING_FEE,
    }
  }

  async historyOf(userId: string, dynastyId: string, limit: number, before?: string): Promise<DynastyHistoryDto[]> {
    const actor = await this.players.requireProfile(userId)
    const isMember = !!(await this.prisma.dynastyMember.count({ where: { dynastyId, playerId: actor.id, leftAt: null } }))
    const rows = await this.prisma.historyEvent.findMany({
      where: { dynastyId, ...(isMember ? {} : { isPublic: true }), ...(before ? { id: { lt: before } } : {}) },
      orderBy: { id: 'desc' },
      take: limit,
      include: { actor: { select: { id: true, username: true, avatar: true } } },
    })
    return rows.map((r) => ({ id: r.id, kind: r.kind, title: r.title, body: r.body, actor: r.actor, createdAt: r.createdAt.toISOString() }))
  }

  async membershipHistory(profileId: string): Promise<MembershipHistoryDto[]> {
    const rows = await this.prisma.dynastyMember.findMany({
      where: { playerId: profileId },
      orderBy: { joinedAt: 'desc' },
      take: 50,
      include: { dynasty: { select: { id: true, name: true, emblem: true } } },
    })
    return rows.map((r) => ({ dynasty: r.dynasty, role: r.role, joinedAt: r.joinedAt.toISOString(), leftAt: r.leftAt?.toISOString() ?? null, leaveReason: r.leaveReason }))
  }

  // ---------------------------------------------------------------------------
  // Ayarlar
  // ---------------------------------------------------------------------------

  async update(userId: string, dynastyId: string, input: UpdateDynastyInput, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, dynastyId, actor.id)
      const { charter, ...profileFields } = input
      if (Object.values(profileFields).some((v) => v !== undefined)) this.requirePerm(m, 'EDIT_PROFILE')
      if (charter !== undefined) this.requirePerm(m, 'EDIT_CHARTER')
      await tx.dynasty.update({ where: { id: dynastyId }, data: input })
      const changed = Object.keys(input).filter((k) => (input as Record<string, unknown>)[k] !== undefined)
      const what = [
        changed.includes('charter') && 'iç yönetmelik',
        changed.includes('joinPolicy') && `katılım biçimi (${JOIN_POLICY_INFO[input.joinPolicy!].name})`,
        (changed.includes('motto') || changed.includes('description') || changed.includes('emblem')) && 'tanıtım',
      ].filter(Boolean)
      await this.history(tx, dynastyId, actor, 'dynasty.updated', `Hanedan bilgileri güncellendi`, `${actor.username} şunları güncelledi: ${what.join(', ')}.`)
      await this.audit.write({ actorUserId: userId, action: 'dynasty.update', targetType: 'dynasty', targetId: dynastyId, client, meta: { fields: changed } }, tx)
    })
    return this.detail(dynastyId)
  }

  // ---------------------------------------------------------------------------
  // Başvurular
  // ---------------------------------------------------------------------------

  async apply(userId: string, dynastyId: string, message: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    return this.prisma.$transaction(async (tx) => {
      await this.lockPlayers(tx, actor.id)
      if (await this.activeMembership(tx, actor.id)) {
        throw conflict('ALREADY_IN_DYNASTY', 'Zaten bir hanedanın üyesisiniz. Başka hanedana geçiş yalnızca davet (transfer teklifi) ile olur.')
      }
      const cd = await this.cooldownUntil(tx, actor.id)
      if (cd) throw conflict('REJOIN_COOLDOWN', `Hanedandan ayrıldıktan sonra ${DYNASTY_REJOIN_COOLDOWN_HOURS} saat başvuru yapamazsınız (bekleme bitişi: ${cd.toISOString()}).`)
      const d = await this.lockActiveDynasty(tx, dynastyId)
      if (d.joinPolicy === 'INVITE_ONLY') throw conflict('INVITE_ONLY', 'Bu hanedan yalnızca davetle üye kabul ediyor.')
      if (d.joinPolicy === 'OPEN') {
        await this.addMember(tx, d, actor, 'MEMBER', 'OPEN')
        await this.history(tx, d.id, actor, 'dynasty.member_joined', `${actor.username} hanedana katıldı`)
        await this.notifyOfficers(tx, d.id, 'MANAGE_APPLICATIONS', { kind: 'dynasty.member_joined', title: `${actor.username} hanedana katıldı`, body: `${actor.username}, ${d.name} hanedanına doğrudan katıldı.`, data: { dynastyId: d.id } }, actor.id)
        await this.audit.write({ actorUserId: userId, action: 'dynasty.join_open', targetType: 'dynasty', targetId: d.id, client }, tx)
        return { joined: true, applicationId: null }
      }
      const pending = await tx.dynastyApplication.count({ where: { applicantId: actor.id, status: 'PENDING' } })
      if (pending >= 5) throw conflict('TOO_MANY_APPLICATIONS', 'Aynı anda en fazla 5 bekleyen başvurunuz olabilir.')
      let appId: string
      try {
        const app = await tx.dynastyApplication.create({ data: { dynastyId: d.id, applicantId: actor.id, message } })
        appId = app.id
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_APPLIED', 'Bu hanedana zaten bekleyen bir başvurunuz var.')
        throw e
      }
      await this.notifyOfficers(tx, d.id, 'MANAGE_APPLICATIONS', { kind: 'dynasty.application', title: `Yeni üyelik başvurusu`, body: `${actor.username}, ${d.name} hanedanına katılmak için başvurdu.`, data: { dynastyId: d.id, applicationId: appId } })
      return { joined: false, applicationId: appId }
    })
  }

  async cancelApplication(userId: string, applicationId: string) {
    const actor = await this.players.requireProfile(userId)
    const r = await this.prisma.dynastyApplication.updateMany({ where: { id: applicationId, applicantId: actor.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } })
    if (!r.count) throw Errors.notFound('Bekleyen başvuru bulunamadı.')
  }

  async listApplications(userId: string, dynastyId: string): Promise<DynastyApplicationDto[]> {
    const actor = await this.players.requireProfile(userId)
    const m = await this.requireMember(this.prisma, dynastyId, actor.id)
    this.requirePerm(m, 'MANAGE_APPLICATIONS')
    const rows = await this.prisma.dynastyApplication.findMany({ where: { dynastyId, status: 'PENDING' }, orderBy: { createdAt: 'asc' }, include: applicationInclude })
    return rows.map(applicationDto)
  }

  async decideApplication(userId: string, applicationId: string, approve: boolean, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const app = await this.prisma.dynastyApplication.findUnique({ where: { id: applicationId } })
    if (!app) throw Errors.notFound('Başvuru bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayers(tx, app.applicantId)
      const d = await this.lockActiveDynasty(tx, app.dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      this.requirePerm(m, 'MANAGE_APPLICATIONS')
      const fresh = await tx.dynastyApplication.findUnique({ where: { id: app.id }, include: { applicant: true } })
      if (!fresh || fresh.status !== 'PENDING') throw conflict('APPLICATION_CLOSED', 'Bu başvuru artık beklemede değil.')
      if (approve) {
        if (await this.activeMembership(tx, fresh.applicantId)) {
          await tx.dynastyApplication.update({ where: { id: app.id }, data: { status: 'CANCELLED', decidedAt: new Date() } })
          throw conflict('APPLICANT_UNAVAILABLE', 'Başvuran oyuncu bu arada başka bir hanedana katıldı.')
        }
        await this.addMember(tx, d, fresh.applicant, 'MEMBER', 'APPLICATION')
      }
      await tx.dynastyApplication.update({ where: { id: app.id }, data: { status: approve ? 'ACCEPTED' : 'DECLINED', decidedById: actor.id, decidedAt: new Date() } })
      if (approve) await this.history(tx, d.id, fresh.applicant, 'dynasty.member_joined', `${fresh.applicant.username} hanedana katıldı`, `Başvurusu ${actor.username} tarafından onaylandı.`)
      await this.notifications.notify(
        {
          userId: fresh.applicant.userId,
          kind: approve ? 'dynasty.application_accepted' : 'dynasty.application_declined',
          title: approve ? `${d.name} başvurunu kabul etti` : `${d.name} başvurunu reddetti`,
          body: approve ? `Artık ${d.name} hanedanının üyesisin.` : `${d.name} hanedanına yaptığın başvuru kabul edilmedi.`,
          data: { dynastyId: d.id },
        },
        tx,
      )
      await this.audit.write({ actorUserId: userId, action: approve ? 'dynasty.application_accept' : 'dynasty.application_decline', targetType: 'dynasty_application', targetId: app.id, client }, tx)
    })
  }

  // ---------------------------------------------------------------------------
  // Davetler ve transfer teklifleri
  // ---------------------------------------------------------------------------

  async invite(userId: string, dynastyId: string, input: Required<InviteInput>, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const invitee = await this.prisma.playerProfile.findUnique({ where: { usernameKey: usernameKey(input.username) } })
    if (!invitee) throw Errors.notFound('Bu adda bir vatandaş bulunamadı.')
    if (invitee.id === actor.id) throw Errors.badRequest('SELF_INVITE', 'Kendinizi davet edemezsiniz.')
    const { inviteId, isTransfer } = await this.prisma.$transaction(async (tx) => {
      const d = await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      this.requirePerm(m, 'INVITE')
      if (input.role !== 'MEMBER') {
        this.requirePerm(m, 'ASSIGN_ROLES')
        if (!outranks(m.role, input.role)) throw Errors.forbidden(`${roleName(input.role)} görevini teklif edemezsiniz; yalnızca kendi rütbenizin altındaki görevleri verebilirsiniz.`)
        await this.assertRoleSlot(tx, d.id, input.role)
      }
      if (input.bonus > 0) {
        this.requirePerm(m, 'OFFER_BONUS')
        const treasury = await this.treasuryAccount(tx, d.id)
        if (treasury.balance < BigInt(input.bonus)) throw unprocessable('INSUFFICIENT_FUNDS', 'Hanedan kasası teklif edilen primi karşılamıyor.')
        if (m.role !== 'HEAD') {
          const left = BigInt(DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT) - (await this.spentLast24h(tx, treasury.id, userId))
          if (BigInt(input.bonus) > left) throw unprocessable('PAYOUT_LIMIT', `Reis dışındaki yetkililer 24 saatte en fazla ${formatAkce(DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT)} çıkarabilir. Kalan hakkınız: ${formatAkce(left > 0n ? left : 0n)}.`)
        }
      }
      const inviteeMembership = await this.activeMembership(tx, invitee.id)
      if (inviteeMembership?.dynastyId === d.id) throw conflict('ALREADY_MEMBER', `${invitee.username} zaten bu hanedanın üyesi.`)
      const pendingCount = await tx.dynastyInvite.count({ where: { dynastyId: d.id, status: 'PENDING', expiresAt: { gt: new Date() } } })
      if (pendingCount >= 100) throw conflict('TOO_MANY_INVITES', 'Aynı anda en fazla 100 bekleyen davet olabilir.')
      await tx.dynastyInvite.updateMany({ where: { dynastyId: d.id, inviteeId: invitee.id, status: 'PENDING', expiresAt: { lte: new Date() } }, data: { status: 'EXPIRED' } })
      let inv
      try {
        inv = await tx.dynastyInvite.create({
          data: { dynastyId: d.id, inviteeId: invitee.id, invitedById: actor.id, role: input.role, bonus: BigInt(input.bonus), message: input.message, expiresAt: new Date(Date.now() + DYNASTY_INVITE_TTL_DAYS * 86_400_000) },
        })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_INVITED', `${invitee.username} için zaten bekleyen bir davet var.`)
        throw e
      }
      const isTransfer = !!inviteeMembership
      const extras = [input.role !== 'MEMBER' && `görev: ${roleName(input.role)}`, input.bonus > 0 && `katılım primi: ${formatAkce(input.bonus)}`].filter(Boolean).join(', ')
      await this.notifications.notify(
        {
          userId: invitee.userId,
          kind: isTransfer ? 'dynasty.transfer_offer' : 'dynasty.invite',
          title: isTransfer ? `${d.name} sana transfer teklifi yaptı` : `${d.name} seni hanedana davet etti`,
          body: `${actor.username} seni ${d.name} hanedanına davet etti${extras ? ` (${extras})` : ''}. Davet ${DYNASTY_INVITE_TTL_DAYS} gün geçerli.`,
          data: { dynastyId: d.id, inviteId: inv.id },
        },
        tx,
      )
      await this.audit.write({ actorUserId: userId, action: 'dynasty.invite', targetType: 'dynasty_invite', targetId: inv.id, client, meta: { role: input.role, bonus: input.bonus, isTransfer } }, tx)
      return { inviteId: inv.id, isTransfer }
    })
    // İlişkili kayıtlar işlem dışında okunur (işlem bağlantısında paralel sorgu olmasın)
    const inv = await this.prisma.dynastyInvite.findUniqueOrThrow({ where: { id: inviteId }, include: inviteInclude })
    return inviteDto(inv, isTransfer)
  }

  async listInvites(userId: string, dynastyId: string): Promise<DynastyInviteDto[]> {
    const actor = await this.players.requireProfile(userId)
    const m = await this.requireMember(this.prisma, dynastyId, actor.id)
    this.requirePerm(m, 'INVITE')
    await this.expireStaleInvites()
    const rows = await this.prisma.dynastyInvite.findMany({ where: { dynastyId, status: 'PENDING' }, orderBy: { createdAt: 'desc' }, include: inviteInclude })
    const memberships = await this.prisma.dynastyMember.findMany({ where: { playerId: { in: rows.map((r) => r.inviteeId) }, leftAt: null }, select: { playerId: true } })
    const inOther = new Set(memberships.map((x) => x.playerId))
    return rows.map((r) => inviteDto(r, inOther.has(r.inviteeId)))
  }

  async revokeInvite(userId: string, inviteId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const inv = await this.prisma.dynastyInvite.findUnique({ where: { id: inviteId } })
    if (!inv) throw Errors.notFound('Davet bulunamadı.')
    const m = await this.requireMember(this.prisma, inv.dynastyId, actor.id)
    this.requirePerm(m, 'INVITE')
    const r = await this.prisma.dynastyInvite.updateMany({ where: { id: inviteId, status: 'PENDING' }, data: { status: 'REVOKED', decidedAt: new Date() } })
    if (!r.count) throw conflict('INVITE_CLOSED', 'Bu davet artık beklemede değil.')
    await this.audit.write({ actorUserId: userId, action: 'dynasty.invite_revoke', targetType: 'dynasty_invite', targetId: inviteId, client })
  }

  async declineInvite(userId: string, inviteId: string) {
    const actor = await this.players.requireProfile(userId)
    const inv = await this.prisma.dynastyInvite.findFirst({ where: { id: inviteId, inviteeId: actor.id }, include: { dynasty: true, invitedBy: true } })
    if (!inv) throw Errors.notFound('Davet bulunamadı.')
    const r = await this.prisma.dynastyInvite.updateMany({ where: { id: inviteId, status: 'PENDING' }, data: { status: 'DECLINED', decidedAt: new Date() } })
    if (!r.count) throw conflict('INVITE_CLOSED', 'Bu davet artık beklemede değil.')
    if (inv.invitedBy) {
      await this.notifications.notify({ userId: inv.invitedBy.userId, kind: 'dynasty.invite_declined', title: `${actor.username} daveti reddetti`, body: `${actor.username}, ${inv.dynasty.name} davetini kabul etmedi.`, data: { dynastyId: inv.dynastyId } })
    }
  }

  /**
   * Daveti kabul eder. Oyuncu başka bir hanedanın üyesiyse bu bir transferdir: eski üyelik "transfer" olarak
   * kapanır, sadakat düşer ve olay dünya gündemine yazılır. Katılım primi kabul anında kasadan ödenir.
   */
  async acceptInvite(userId: string, inviteId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const inv = await this.prisma.dynastyInvite.findFirst({ where: { id: inviteId, inviteeId: actor.id } })
    if (!inv) throw Errors.notFound('Davet bulunamadı.')
    if (inv.status === 'PENDING' && inv.expiresAt <= new Date()) {
      await this.prisma.dynastyInvite.updateMany({ where: { id: inv.id, status: 'PENDING' }, data: { status: 'EXPIRED' } })
      throw conflict('INVITE_EXPIRED', 'Bu davetin süresi dolmuş.')
    }
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayers(tx, actor.id)
      const current = await this.activeMembership(tx, actor.id)
      const locked = await this.lockDynasties(tx, inv.dynastyId, ...(current ? [current.dynastyId] : []))
      const d = locked.get(inv.dynastyId)!
      if (d.status !== 'ACTIVE') throw conflict('DYNASTY_DISSOLVED', 'Bu hanedan dağılmış.')
      const fresh = await tx.dynastyInvite.findUnique({ where: { id: inv.id }, include: { invitedBy: true } })
      if (!fresh || fresh.status !== 'PENDING') throw conflict('INVITE_CLOSED', 'Bu davet artık beklemede değil.')
      if (current?.dynastyId === d.id) throw conflict('ALREADY_MEMBER', 'Zaten bu hanedanın üyesisiniz.')
      if (current?.role === 'HEAD') throw conflict('HEAD_MUST_TRANSFER', 'Hanedan reisi başka hanedana geçemez. Önce reisliği devredin.')
      const old = current ? locked.get(current.dynastyId)! : null
      const actorLive = (await tx.playerProfile.findUnique({ where: { id: actor.id } }))!

      if (current && old) {
        await tx.dynastyMember.update({ where: { id: current.id }, data: { leftAt: new Date(), leaveReason: 'TRANSFERRED' } })
        await tx.playerProfile.update({ where: { id: actor.id }, data: { loyalty: Math.max(0, actorLive.loyalty - LOYALTY_PENALTY_TRANSFER) } })
      }
      // Teklif edilen görev artık doluysa kabul edilemez (oyuncuya açıkça söylenir)
      await this.addMember(tx, d, actorLive, fresh.role, current ? 'TRANSFER' : 'INVITE')
      if (fresh.bonus > 0n) {
        const treasury = await this.treasuryAccount(tx, d.id)
        const main = await this.ledger.mainAccount(actor.id)
        try {
          await this.ledger.post(tx, {
            type: 'DYNASTY_BONUS',
            idempotencyKey: `dynasty-bonus:${fresh.id}`,
            description: `${d.name} katılım primi`,
            // Prim, daveti gönderen yetkilinin günlük çıkış hakkından sayılır
            initiatedByUserId: fresh.invitedBy?.userId ?? null,
            lines: [
              { accountId: treasury.id, amount: -fresh.bonus },
              { accountId: main.id, amount: fresh.bonus },
            ],
          })
        } catch (e) {
          if (e instanceof AppException && e.code === 'INSUFFICIENT_FUNDS') throw unprocessable('INSUFFICIENT_FUNDS', 'Hanedan kasası teklif edilen primi artık karşılamıyor; davet kabul edilemedi.')
          throw e
        }
      }
      await tx.dynastyInvite.update({ where: { id: fresh.id }, data: { status: 'ACCEPTED', decidedAt: new Date() } })

      const roleText = fresh.role !== 'MEMBER' ? ` ${roleName(fresh.role)} olarak` : ''
      if (current && old) {
        await this.history(tx, d.id, actor, 'dynasty.transfer_in', `${actor.username} ${old.name} hanedanından geldi`, `${actor.username}${roleText} katıldı.`, { public: true, importance: 2 })
        await this.history(tx, old.id, actor, 'dynasty.transfer_out', `${actor.username} ${d.name} hanedanına geçti`, `Sadakat ${LOYALTY_PENALTY_TRANSFER} puan düştü.`)
        await this.notifyOfficers(tx, old.id, 'KICK', { kind: 'dynasty.member_left', title: `${actor.username} hanedandan ayrıldı`, body: `${actor.username}, ${d.name} hanedanının transfer teklifini kabul etti.`, data: { dynastyId: old.id } })
      } else {
        await this.history(tx, d.id, actor, 'dynasty.member_joined', `${actor.username} hanedana katıldı`, `${actor.username} daveti kabul ederek${roleText} katıldı.`)
      }
      if (fresh.invitedBy) {
        await this.notifications.notify({ userId: fresh.invitedBy.userId, kind: 'dynasty.invite_accepted', title: `${actor.username} daveti kabul etti`, body: `${actor.username} artık ${d.name} üyesi.`, data: { dynastyId: d.id } }, tx)
      }
      await this.audit.write({ actorUserId: userId, action: current ? 'dynasty.transfer' : 'dynasty.invite_accept', targetType: 'dynasty_invite', targetId: fresh.id, client, meta: { from: current?.dynastyId ?? null, to: d.id, bonus: fresh.bonus.toString() } }, tx)
    })
    return this.mine(userId)
  }

  // ---------------------------------------------------------------------------
  // Kadro yönetimi
  // ---------------------------------------------------------------------------

  async assignRole(userId: string, dynastyId: string, targetProfileId: string, role: DynastyRole, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const d = await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      this.requirePerm(m, 'ASSIGN_ROLES')
      if (targetProfileId === actor.id) throw Errors.badRequest('SELF_ROLE', 'Kendi görevinizi değiştiremezsiniz.')
      const target = await tx.dynastyMember.findFirst({ where: { dynastyId: d.id, playerId: targetProfileId, leftAt: null }, include: { player: true } })
      if (!target) throw Errors.notFound('Üye bulunamadı.')
      if (!outranks(m.role, target.role)) throw Errors.forbidden('Yalnızca kendi rütbenizin altındaki üyelerin görevini değiştirebilirsiniz.')
      if (!outranks(m.role, role)) throw Errors.forbidden(`${roleName(role)} görevini veremezsiniz; yalnızca kendi rütbenizin altındaki görevleri atayabilirsiniz.`)
      if (target.role === role) return
      await this.assertRoleSlot(tx, d.id, role, target.playerId)
      await tx.dynastyMember.update({ where: { id: target.id }, data: { role } })
      await this.history(tx, d.id, target.player, 'dynasty.role_changed', `${target.player.username}: ${roleName(role)}`, `${actor.username}, ${target.player.username} adlı üyeyi ${roleName(target.role)} görevinden ${roleName(role)} görevine getirdi.`)
      await this.notifications.notify({ userId: target.player.userId, kind: 'dynasty.role_changed', title: `Yeni görevin: ${roleName(role)}`, body: `${actor.username} seni ${d.name} hanedanında ${roleName(role)} görevine atadı.`, data: { dynastyId: d.id } }, tx)
      await this.audit.write({ actorUserId: userId, action: 'dynasty.assign_role', targetType: 'dynasty_member', targetId: target.id, client, meta: { from: target.role, to: role } }, tx)
    })
    return this.detail(dynastyId)
  }

  async kick(userId: string, dynastyId: string, targetProfileId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    if (targetProfileId === actor.id) throw Errors.badRequest('SELF_KICK', 'Kendinizi çıkaramazsınız; hanedandan ayrılmayı kullanın.')
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayers(tx, targetProfileId)
      const d = await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      this.requirePerm(m, 'KICK')
      const target = await tx.dynastyMember.findFirst({ where: { dynastyId: d.id, playerId: targetProfileId, leftAt: null }, include: { player: true } })
      if (!target) throw Errors.notFound('Üye bulunamadı.')
      if (!outranks(m.role, target.role)) throw Errors.forbidden('Yalnızca kendi rütbenizin altındaki üyeleri çıkarabilirsiniz.')
      await tx.dynastyMember.update({ where: { id: target.id }, data: { leftAt: new Date(), leaveReason: 'KICKED' } })
      await this.history(tx, d.id, target.player, 'dynasty.member_kicked', `${target.player.username} hanedandan çıkarıldı`, `${actor.username} tarafından çıkarıldı.`)
      await this.notifications.notify({ userId: target.player.userId, kind: 'dynasty.kicked', title: `${d.name} hanedanından çıkarıldın`, body: `${actor.username} seni hanedandan çıkardı. Başka bir hanedana hemen başvurabilirsin.`, data: { dynastyId: d.id } }, tx)
      await this.audit.write({ actorUserId: userId, action: 'dynasty.kick', targetType: 'dynasty_member', targetId: target.id, client }, tx)
    })
    return this.detail(dynastyId)
  }

  async transferHead(userId: string, dynastyId: string, targetProfileId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const d = await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      if (m.role !== 'HEAD') throw Errors.forbidden('Reisliği yalnızca hanedan reisi devredebilir.')
      if (targetProfileId === actor.id) throw Errors.badRequest('SELF_TRANSFER', 'Zaten reissiniz.')
      const target = await tx.dynastyMember.findFirst({ where: { dynastyId: d.id, playerId: targetProfileId, leftAt: null }, include: { player: true } })
      if (!target) throw Errors.notFound('Üye bulunamadı.')
      // Sıra önemli: tek reis kuralı (kısmi benzersiz indeks) hiçbir anda ihlal edilmez
      await tx.dynastyMember.update({ where: { id: m.id }, data: { role: 'MEMBER' } })
      await tx.dynastyMember.update({ where: { id: target.id }, data: { role: 'HEAD' } })
      const consul = await tx.dynastyMember.count({ where: { dynastyId: d.id, role: 'CONSUL', leftAt: null } })
      if (!consul) await tx.dynastyMember.update({ where: { id: m.id }, data: { role: 'CONSUL' } })
      await this.history(tx, d.id, target.player, 'dynasty.head_changed', `${d.name} hanedanının yeni reisi ${target.player.username}`, `${actor.username} reisliği devretti.`, { public: true, importance: 2 })
      await this.notifications.notify({ userId: target.player.userId, kind: 'dynasty.head_changed', title: `Artık ${d.name} hanedanının reisisin`, body: `${actor.username} reisliği sana devretti.`, data: { dynastyId: d.id } }, tx)
      await this.audit.write({ actorUserId: userId, action: 'dynasty.transfer_head', targetType: 'dynasty', targetId: d.id, client, meta: { to: target.playerId } }, tx)
    })
    return this.detail(dynastyId)
  }

  /**
   * Hanedandan ayrılma. Reis, başka üye varken ayrılamaz (önce devretmeli). Tek üye reis ayrılırsa hanedan
   * dağılır: kasadaki bakiye reise aktarılır, bekleyen davet ve başvurular kapanır, ad tarihte korunur.
   */
  async leave(userId: string, dynastyId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    let dissolved = false
    await this.prisma.$transaction(async (tx) => {
      await this.lockPlayers(tx, actor.id)
      const d = await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      if (m.role === 'HEAD') {
        const others = await tx.dynastyMember.count({ where: { dynastyId: d.id, leftAt: null, playerId: { not: actor.id } } })
        if (others > 0) throw conflict('HEAD_MUST_TRANSFER', 'Reis, hanedanda başka üye varken ayrılamaz. Önce reisliği bir üyeye devredin.')
        // Önce hanedanın çalışanlarına orantılı son maaşları ödenir, ilanlar kapanır; kalan kasa reise geçer.
        await this.payroll.closeAllForDynasty(tx, d.id)
        const treasury = await this.treasuryAccount(tx, d.id)
        if (treasury.balance > 0n) {
          const main = await this.ledger.mainAccount(actor.id)
          await this.ledger.post(tx, {
            type: 'DYNASTY_DISSOLUTION',
            idempotencyKey: `dynasty-dissolution:${d.id}`,
            description: `${d.name} dağıldı — kasa reise devredildi`,
            initiatedByUserId: userId,
            lines: [
              { accountId: treasury.id, amount: -treasury.balance },
              { accountId: main.id, amount: treasury.balance },
            ],
          })
        }
        await tx.dynastyMember.update({ where: { id: m.id }, data: { leftAt: new Date(), leaveReason: 'DISSOLVED' } })
        await tx.dynasty.update({ where: { id: d.id }, data: { status: 'DISSOLVED', dissolvedAt: new Date() } })
        await tx.dynastyInvite.updateMany({ where: { dynastyId: d.id, status: 'PENDING' }, data: { status: 'REVOKED', decidedAt: new Date() } })
        await tx.dynastyApplication.updateMany({ where: { dynastyId: d.id, status: 'PENDING' }, data: { status: 'CANCELLED', decidedAt: new Date() } })
        await this.history(tx, d.id, actor, 'dynasty.dissolved', `${d.name} dağıldı`, `Son üye ${actor.username} hanedandan ayrıldı.`, { public: true, importance: 2 })
        await this.audit.write({ actorUserId: userId, action: 'dynasty.dissolve', targetType: 'dynasty', targetId: d.id, client, meta: { treasury: treasury.balance.toString() } }, tx)
        dissolved = true
        return
      }
      await tx.dynastyMember.update({ where: { id: m.id }, data: { leftAt: new Date(), leaveReason: 'LEFT' } })
      await tx.playerProfile.update({ where: { id: actor.id }, data: { loyalty: Math.max(0, m.player.loyalty - LOYALTY_PENALTY_LEAVE) } })
      await this.history(tx, d.id, actor, 'dynasty.member_left', `${actor.username} hanedandan ayrıldı`, `Sadakat ${LOYALTY_PENALTY_LEAVE} puan düştü.`)
      await this.notifyOfficers(tx, d.id, 'KICK', { kind: 'dynasty.member_left', title: `${actor.username} hanedandan ayrıldı`, body: `${actor.username}, ${d.name} hanedanından kendi isteğiyle ayrıldı.`, data: { dynastyId: d.id } })
      await this.audit.write({ actorUserId: userId, action: 'dynasty.leave', targetType: 'dynasty', targetId: d.id, client }, tx)
    })
    return { dissolved }
  }

  // ---------------------------------------------------------------------------
  // Hanedan kasası
  // ---------------------------------------------------------------------------

  async treasury(userId: string, dynastyId: string, limit: number, before?: bigint): Promise<{ accountNumber: string; balance: string; lines: LedgerLineDto[] }> {
    const actor = await this.players.requireProfile(userId)
    await this.requireMember(this.prisma, dynastyId, actor.id)
    const t = await this.treasuryAccount(this.prisma, dynastyId)
    return { accountNumber: t.number, balance: t.balance.toString(), lines: await this.ledger.statement(t.id, limit, before) }
  }

  async deposit(userId: string, dynastyId: string, input: DepositInput, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const d = await this.lockActiveDynasty(tx, dynastyId)
      await this.requireMember(tx, d.id, actor.id)
      const treasury = await this.treasuryAccount(tx, d.id)
      const main = await this.ledger.mainAccount(actor.id)
      const { replayed } = await this.ledger.post(tx, {
        type: 'DYNASTY_DEPOSIT',
        idempotencyKey: `dynasty-deposit:${actor.id}:${input.idempotencyKey}`,
        description: `${d.name} kasasına bağış`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -BigInt(input.amount) },
          { accountId: treasury.id, amount: BigInt(input.amount) },
        ],
      })
      if (replayed) return
      await this.history(tx, d.id, actor, 'dynasty.deposit', `${actor.username} kasaya ${formatAkce(input.amount)} bağışladı`)
      await this.audit.write({ actorUserId: userId, action: 'dynasty.deposit', targetType: 'dynasty', targetId: d.id, client, meta: { amount: input.amount } }, tx)
    })
    return this.treasury(userId, dynastyId, 20)
  }

  async payout(userId: string, dynastyId: string, input: PayoutInput, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const d = await this.lockActiveDynasty(tx, dynastyId)
      const m = await this.requireMember(tx, d.id, actor.id)
      this.requirePerm(m, 'TREASURY_PAYOUT')
      const target = await tx.dynastyMember.findFirst({ where: { dynastyId: d.id, playerId: input.profileId, leftAt: null }, include: { player: true } })
      if (!target) throw Errors.notFound('Ödeme yalnızca hanedanın etkin üyelerine yapılabilir.')
      if (target.playerId === actor.id && m.role !== 'HEAD') throw Errors.forbidden('Reis dışındaki yetkililer kasadan kendilerine ödeme yapamaz.')
      const treasury = await this.treasuryAccount(tx, d.id)
      const key = `dynasty-payout:${d.id}:${input.idempotencyKey}`
      const replay = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })
      if (replay) return
      if (m.role !== 'HEAD') {
        const left = BigInt(DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT) - (await this.spentLast24h(tx, treasury.id, userId))
        if (BigInt(input.amount) > left) {
          throw unprocessable('PAYOUT_LIMIT', `Reis dışındaki yetkililer 24 saatte en fazla ${formatAkce(DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT)} ödeme yapabilir. Kalan hakkınız: ${formatAkce(left > 0n ? left : 0n)}.`)
        }
      }
      const main = await this.ledger.mainAccount(target.playerId)
      try {
        await this.ledger.post(tx, {
          type: 'DYNASTY_PAYOUT',
          idempotencyKey: key,
          description: `${d.name} kasasından: ${input.reason}`,
          initiatedByUserId: userId,
          lines: [
            { accountId: treasury.id, amount: -BigInt(input.amount) },
            { accountId: main.id, amount: BigInt(input.amount) },
          ],
        })
      } catch (e) {
        if (e instanceof AppException && e.code === 'INSUFFICIENT_FUNDS') throw unprocessable('INSUFFICIENT_FUNDS', 'Hanedan kasasında bu ödeme için yeterli bakiye yok.')
        throw e
      }
      await this.history(tx, d.id, actor, 'dynasty.payout', `Kasadan ${target.player.username} adlı üyeye ${formatAkce(input.amount)} ödendi`, `Açıklama: ${input.reason} — onaylayan: ${actor.username}`)
      if (target.playerId !== actor.id) {
        await this.notifications.notify({ userId: target.player.userId, kind: 'dynasty.payout', title: `${d.name} kasasından ${formatAkce(input.amount)} aldın`, body: `${actor.username} ödeme yaptı. Açıklama: ${input.reason}`, data: { dynastyId: d.id } }, tx)
      }
      await this.audit.write({ actorUserId: userId, action: 'dynasty.payout', targetType: 'dynasty', targetId: d.id, client, meta: { to: target.playerId, amount: input.amount, reason: input.reason } }, tx)
    })
    return this.treasury(userId, dynastyId, 20)
  }
}

// -----------------------------------------------------------------------------
// DTO dönüştürücüler
// -----------------------------------------------------------------------------

const inviteInclude = {
  dynasty: { select: { id: true, name: true, emblem: true } },
  invitee: { select: { id: true, username: true, avatar: true } },
  invitedBy: { select: { id: true, username: true } },
} as const

const applicationInclude = {
  dynasty: { select: { id: true, name: true, emblem: true } },
  applicant: { select: { id: true, username: true, avatar: true, citizenNo: true, loyalty: true } },
} as const

function inviteDto(
  i: {
    id: string
    role: DynastyRole
    bonus: bigint
    message: string
    expiresAt: Date
    createdAt: Date
    dynasty: { id: string; name: string; emblem: number }
    invitee: { id: string; username: string; avatar: number }
    invitedBy: { id: string; username: string } | null
  },
  isTransfer: boolean,
): DynastyInviteDto {
  return {
    id: i.id,
    dynasty: i.dynasty,
    invitee: i.invitee,
    invitedBy: i.invitedBy,
    role: i.role,
    bonus: i.bonus.toString(),
    message: i.message,
    isTransfer,
    expiresAt: i.expiresAt.toISOString(),
    createdAt: i.createdAt.toISOString(),
  }
}

function applicationDto(a: {
  id: string
  message: string
  createdAt: Date
  dynasty: { id: string; name: string; emblem: number }
  applicant: { id: string; username: string; avatar: number; citizenNo: number; loyalty: number }
}): DynastyApplicationDto {
  return { id: a.id, dynasty: a.dynasty, applicant: a.applicant, message: a.message, createdAt: a.createdAt.toISOString() }
}
