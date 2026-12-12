import { Injectable } from '@nestjs/common'
import {
  OFFICE_INFO,
  CURRENCY,
  DYNASTY_ROLE_INFO,
  OCCUPATION_INFO,
  type Occupation,
  type DynastyRole,
  STARTING_GRANT,
  formatAkce,
  sharePercent,
  type CreateCitizenInput,
  type MeDto,
  type PlayerProfileDto,
  type UpdateProfileInput,
} from '@hanedan/shared'
import { PresenceService } from '../core/presence.service.js'
import { PrismaService } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import { isReservedUsername, usernameKey } from '../common/turkish.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { toSessionUser } from '../auth/auth.service.js'
import type { PlayerProfile } from '../generated/prisma/client.js'

export type DynastyBrief = PlayerProfileDto['dynasty']

export type JobBrief = { occupation: string; employer: string; jobTitle: string } | null
export type CompanyBriefs = PlayerProfileDto['companies']

export type PoliticsBrief = { party: PlayerProfileDto['party']; offices: PlayerProfileDto['offices'] }

export function toProfileDto(p: PlayerProfile, dynasty: DynastyBrief = null, job: JobBrief = null, companies: CompanyBriefs = [], online = false, politics: PoliticsBrief = { party: null, offices: [] }): PlayerProfileDto {
  return {
    id: p.id,
    username: p.username,
    avatar: p.avatar,
    bio: p.bio,
    citizenNo: p.citizenNo,
    citizenStatus: p.citizenStatus,
    joinedAt: p.joinedAt.toISOString(),
    careerDays: Math.floor((Date.now() - p.joinedAt.getTime()) / 86_400_000),
    prestige: p.prestige,
    reputation: p.reputation,
    loyalty: p.loyalty,
    // Meslek/işveren etkin iş sözleşmesinden gelir.
    occupation: job?.occupation ?? null,
    employer: job?.employer ?? null,
    jobTitle: job?.jobTitle ?? null,
    dynasty,
    party: politics.party,
    offices: politics.offices,
    companies,
    lastSeenAt: p.lastSeenAt.toISOString(),
    online,
  }
}

@Injectable()
export class PlayersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: LedgerService,
    private readonly notifications: NotificationsService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
    private readonly audit: AuditService,
    private readonly presence: PresenceService,
  ) {}

  /** Oyuncunun etkin hanedan üyeliği (profil kartlarında gösterilir). */
  async dynastyBrief(profileId: string): Promise<DynastyBrief> {
    const m = await this.prisma.dynastyMember.findFirst({
      where: { playerId: profileId, leftAt: null },
      select: { role: true, dynasty: { select: { id: true, name: true, emblem: true } } },
    })
    if (!m) return null
    return { ...m.dynasty, role: m.role, roleName: DYNASTY_ROLE_INFO[m.role as DynastyRole].name }
  }

  async hasEverWorked(profileId: string) {
    return (await this.prisma.employmentContract.count({ where: { employeeId: profileId } })) > 0
  }

  /** Oyuncunun etkin iş sözleşmesi (meslek, işveren adı, pozisyon). */
  async jobBrief(profileId: string): Promise<JobBrief> {
    const c = await this.prisma.employmentContract.findFirst({
      where: { employeeId: profileId, status: 'ACTIVE' },
      select: { occupation: true, title: true, employerPlayer: { select: { username: true } }, employerDynasty: { select: { name: true } }, employerCompany: { select: { name: true } } },
    })
    if (!c) return null
    return { occupation: OCCUPATION_INFO[c.occupation as Occupation].name, employer: c.employerPlayer?.username ?? c.employerDynasty?.name ?? c.employerCompany?.name ?? '—', jobTitle: c.title }
  }

  /** Oyuncunun yönettiği ya da ortağı olduğu etkin şirketler. */
  async companyBriefs(profileId: string): Promise<CompanyBriefs> {
    const [roles, holdings] = await Promise.all([
      this.prisma.companyOfficer.findMany({ where: { playerId: profileId, company: { status: 'ACTIVE' } }, select: { role: true, company: { select: { id: true, name: true, sector: true } } } }),
      this.prisma.shareHolding.findMany({ where: { holderId: profileId }, orderBy: { shares: 'desc' }, select: { shares: true, company: { select: { id: true, name: true, sector: true, totalShares: true } } } }),
    ])
    const out = new Map<string, CompanyBriefs[number]>()
    for (const h of holdings) out.set(h.company.id, { id: h.company.id, name: h.company.name, sector: h.company.sector, role: null, percent: sharePercent(h.shares, h.company.totalShares) })
    for (const r of roles) out.set(r.company.id, { ...(out.get(r.company.id) ?? { id: r.company.id, name: r.company.name, sector: r.company.sector, percent: null }), role: r.role })
    return [...out.values()]
  }

  /** Parti üyeliği ve makam geçmişi (görevdekiler önce) */
  async politicsBrief(profileId: string): Promise<PoliticsBrief> {
    const [m, terms] = await Promise.all([
      this.prisma.partyMember.findUnique({ where: { playerId: profileId }, select: { status: true, role: true, party: { select: { id: true, name: true, abbreviation: true, color: true } } } }),
      this.prisma.officeTerm.findMany({ where: { playerId: profileId }, orderBy: [{ startedAt: 'desc' }], take: 20, select: { office: true, startedAt: true, endedAt: true, endReason: true, party: { select: { abbreviation: true } } } }),
    ])
    return {
      party: m?.status === 'ACTIVE' ? { ...m.party, role: m.role } : null,
      offices: terms
        .sort((a, b) => Number(!!a.endedAt) - Number(!!b.endedAt))
        .map((t) => ({ office: t.office, name: OFFICE_INFO[t.office].name, startedAt: t.startedAt.toISOString(), endedAt: t.endedAt?.toISOString() ?? null, endReason: t.endReason, party: t.party?.abbreviation ?? null })),
    }
  }

  async profileDto(p: PlayerProfile) {
    const [dynasty, job, companies, online, politics] = await Promise.all([
      this.dynastyBrief(p.id),
      this.jobBrief(p.id),
      this.companyBriefs(p.id),
      this.presence.isOnline([p.id]).catch(() => new Set<string>()),
      this.politicsBrief(p.id),
    ])
    return toProfileDto(p, dynasty, job, companies, online.has(p.id), politics)
  }

  async me(userId: string): Promise<MeDto> {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, include: { profile: true } })
    if (!user) throw Errors.unauthorized()
    return { user: toSessionUser(user), profile: user.profile ? await this.profileDto(user.profile) : null }
  }

  async requireProfile(userId: string) {
    const p = await this.prisma.playerProfile.findUnique({ where: { userId } })
    if (!p) throw Errors.conflict('NO_PROFILE', 'Önce vatandaşlık başvurunuzu tamamlayın.')
    return p
  }

  async usernameAvailable(username: string) {
    if (isReservedUsername(username)) return { available: false, reason: 'Bu oyuncu adı sisteme ayrılmış.' }
    const taken = await this.prisma.playerProfile.count({ where: { usernameKey: usernameKey(username) } })
    return taken ? { available: false, reason: 'Bu oyuncu adı alınmış.' } : { available: true }
  }

  /**
   * Vatandaşlık: profil + ana banka hesabı + eşit başlangıç sermayesi + hoş geldin bildirimi +
   * dünya gündemi kaydı. Hepsi tek bir veritabanı işleminde; biri başarısız olursa hiçbiri yazılmaz.
   */
  async createCitizen(userId: string, input: Required<CreateCitizenInput>, client: ClientInfo): Promise<MeDto> {
    if (isReservedUsername(input.username)) throw Errors.conflict('USERNAME_RESERVED', 'Bu oyuncu adı sisteme ayrılmış.')
    const existing = await this.prisma.playerProfile.findUnique({ where: { userId }, select: { id: true } })
    if (existing) throw Errors.conflict('ALREADY_CITIZEN', 'Zaten vatandaşsınız.')
    const season = await this.seasons.current()

    try {
      await this.prisma.$transaction(async (tx) => {
        // Vatandaşlık numarası boşluksuz verilir: başarısız denemeler numara tüketmez
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('hanedan:citizen_no'))`
        const last = await tx.playerProfile.aggregate({ _max: { citizenNo: true } })
        const profile = await tx.playerProfile.create({
          data: {
            userId,
            username: input.username,
            usernameKey: usernameKey(input.username),
            avatar: input.avatar,
            bio: input.bio,
            citizenNo: (last._max.citizenNo ?? 0) + 1,
          },
        })
        const account = await tx.account.create({
          data: { ownerType: 'PLAYER', kind: 'MAIN', playerId: profile.id, name: `${profile.username} — Ana Hesap` },
        })
        const mint = await this.ledger.systemAccountId(tx, 'MINT')
        await this.ledger.post(tx, {
          type: 'STARTING_GRANT',
          idempotencyKey: `starting-grant:${profile.id}`,
          description: 'Vatandaşlık başlangıç sermayesi',
          initiatedByUserId: userId,
          lines: [
            { accountId: mint, amount: -BigInt(STARTING_GRANT) },
            { accountId: account.id, amount: BigInt(STARTING_GRANT) },
          ],
        })
        await this.notifications.notify(
          {
            userId,
            kind: 'welcome',
            title: `Hoş geldin, ${profile.username}`,
            body: `${profile.citizenNo} numaralı vatandaş olarak kaydın tamamlandı. Hesabına ${formatAkce(STARTING_GRANT)} başlangıç sermayesi yatırıldı. Her vatandaş eşit şartlarla başlar; gerisi senin kararlarına bağlı.`,
            data: { citizenNo: profile.citizenNo },
          },
          tx,
        )
        await this.world.record(
          {
            kind: 'citizen.joined',
            title: `${profile.username} vatandaş oldu`,
            body: `${profile.citizenNo} numaralı vatandaş olarak dünyaya adım attı.`,
            actorProfileId: profile.id,
            seasonId: season.id,
            data: { citizenNo: profile.citizenNo },
          },
          tx,
        )
        await this.audit.write(
          { actorUserId: userId, action: 'player.citizenship', targetType: 'player_profile', targetId: profile.id, client, meta: { grant: STARTING_GRANT, currency: CURRENCY.name } },
          tx,
        )
      })
    } catch (e) {
      if (isUniqueViolation(e, 'username_key') || isUniqueViolation(e, 'usernameKey')) {
        throw Errors.conflict('USERNAME_TAKEN', 'Bu oyuncu adı alınmış.')
      }
      if (isUniqueViolation(e, 'user_id') || isUniqueViolation(e, 'userId')) throw Errors.conflict('ALREADY_CITIZEN', 'Zaten vatandaşsınız.')
      throw e
    }
    return this.me(userId)
  }

  async updateProfile(userId: string, input: UpdateProfileInput, client: ClientInfo) {
    const p = await this.requireProfile(userId)
    const updated = await this.prisma.playerProfile.update({
      where: { id: p.id },
      data: { ...(input.avatar !== undefined ? { avatar: input.avatar } : {}), ...(input.bio !== undefined ? { bio: input.bio } : {}) },
    })
    await this.audit.write({ actorUserId: userId, action: 'player.profile_update', targetType: 'player_profile', targetId: p.id, client, meta: { fields: Object.keys(input) } })
    return this.profileDto(updated)
  }

  async publicProfile(profileId: string): Promise<PlayerProfileDto> {
    const p = await this.prisma.playerProfile.findUnique({ where: { id: profileId } })
    if (!p) throw Errors.notFound('Oyuncu bulunamadı.')
    return this.profileDto(p)
  }
}
