import { Inject, Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common'
import { randomInt } from 'node:crypto'
import {
  ATHLETE_START_FORM,
  CHAMPION_PRESTIGE,
  CLUB_FOUNDING_FEE,
  DAILY_FORM_DECAY,
  MATCHDAY_INTERVAL_HOURS,
  MAX_BOARD_MEMBERS,
  MAX_CLUBS_AS_PRESIDENT,
  PRESTIGE_DRAW,
  PRESTIGE_LOSS,
  PRESTIGE_WIN,
  SPORTS,
  SPORT_INFO,
  TRAIN_COOLDOWN_HOURS,
  TRAIN_GAIN,
  TRANSFER_OFFER_TTL_DAYS,
  clubStrength,
  forfeitScore,
  formatAkce,
  matchPoints,
  roundPairings,
  simulateMatch,
  squadMax,
  taxOf,
  type ClubBriefDto,
  type ClubDto,
  type FoundClubInput,
  type LeagueBriefDto,
  type LeagueDto,
  type MatchDto,
  type MySportsDto,
  type Sport,
  type SponsorInput,
  type TransferDto,
  type TransferOfferInput,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { AuditService } from '../core/audit.service.js'
import { ENV, type Env } from '../config/env.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService, type LedgerLine } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { CompanyCoreService, companyNameKey } from '../companies/company-core.service.js'
import { mergeLines } from '../media/media.service.js'
import type { SportsClub, SportsMatch, SportsTransfer } from '../generated/prisma/client.js'

type Db = Tx | PrismaService
const playerSel = { select: { id: true, username: true, avatar: true } } as const
const conflict = Errors.conflict
const DAY = 86_400_000
const HOUR = 3_600_000
/** Kriptografik rastgele [0,1) */
const cryptoRand = () => randomInt(0, 2 ** 32) / 2 ** 32

/**
 * SPOR — kulüpler, yönetim kurulu, gerçek oyunculardan kadro (transfer teklifleri), antrenman, taraftar, sponsorluk,
 * ligler ve maç günleri. Kadro asla otomatik/NPC sporcuyla doldurulmaz; boş pozisyon gücü düşürür.
 * Otomatik sistem yalnızca hesaplar: maç günü eşleşme + sonuç, form erimesi, sözleşme ve teklif süreleri, lig bitişi.
 * Kilit sırası: oyuncu kilitleri → kulüp kilitleri (kimliğe göre sıralı) → satırlar.
 */
@Injectable()
export class SportsService implements OnModuleInit, OnModuleDestroy {
  private readonly log = new Logger('Spor')
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly core: CompanyCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly players: PlayersService,
    private readonly seasons: SeasonsService,
    private readonly audit: AuditService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  onModuleInit() {
    if (this.env.NODE_ENV === 'test') return
    this.timer = setInterval(() => void this.tick(), 5 * 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  private async tick() {
    try {
      const got = await this.redis.set('hanedan:lock:sports', '1', 'PX', 4 * 60_000, 'NX')
      if (got !== 'OK') return
      const swept = await this.sweep()
      const played = await this.runDueMatchdays()
      const finished = await this.finishEndedLeagues()
      if (swept || played || finished) this.log.log(`süre dolumu: ${swept}, maç günü: ${played}, biten lig: ${finished}`)
    } catch (e) {
      this.log.error(`Spor zamanlayıcısı hata verdi: ${(e as Error).message}`)
    }
  }

  // ---------------------------------------------------------------------------
  // Yardımcılar
  // ---------------------------------------------------------------------------

  private async lockClubs(tx: Tx, ...ids: string[]) {
    for (const id of [...new Set(ids)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:club:' + id}))`
  }

  private async lockClub(tx: Tx, id: string) {
    await this.lockClubs(tx, id)
    const c = await tx.sportsClub.findUnique({ where: { id } })
    if (!c) throw Errors.notFound('Kulüp bulunamadı.')
    if (c.status !== 'ACTIVE') throw conflict('CLUB_DISSOLVED', 'Bu kulüp kapanmış.')
    return c
  }

  async clubAccount(db: Db, clubId: string) {
    const a = await db.account.findUnique({ where: { sportsClubId_kind: { sportsClubId: clubId, kind: 'MAIN' } } })
    if (!a) throw new Error('Kulüp hesabı bulunamadı')
    return a
  }

  private async member(db: Db, clubId: string, playerId: string) {
    return db.sportsMember.findUnique({ where: { clubId_playerId: { clubId, playerId } } })
  }

  /** Başkan ya da etkin yönetim kurulu üyesi mi? */
  private async canManage(db: Db, clubId: string, playerId: string) {
    const m = await this.member(db, clubId, playerId)
    return !!m && m.status === 'ACTIVE' && (m.role === 'PRESIDENT' || m.role === 'BOARD')
  }

  private async requireManage(db: Db, clubId: string, playerId: string) {
    if (!(await this.canManage(db, clubId, playerId))) throw Errors.forbidden('Bu işlemi yalnızca kulüp başkanı ve yönetim kurulu yapabilir.')
  }

  private async requirePresident(db: Db, clubId: string, playerId: string) {
    const m = await this.member(db, clubId, playerId)
    if (m?.role !== 'PRESIDENT') throw Errors.forbidden('Bu işlemi yalnızca kulüp başkanı yapabilir.')
  }

  private async president(db: Db, clubId: string) {
    return db.sportsMember.findFirst({ where: { clubId, role: 'PRESIDENT' }, include: { player: playerSel } })
  }

  private async notifyManagers(tx: Tx, clubId: string, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }, except?: string) {
    const ms = await tx.sportsMember.findMany({ where: { clubId, status: 'ACTIVE', role: { in: ['PRESIDENT', 'BOARD'] } }, select: { playerId: true } })
    for (const m of ms) if (m.playerId !== except) await this.core.notifyPlayer(tx, m.playerId, n)
  }

  /** Kulüp gücü (açık formül): kadro formları + taraftar + prestij */
  private async strengthOf(db: Db, club: Pick<SportsClub, 'id' | 'sport' | 'prestige'>) {
    const [athletes, fans] = await Promise.all([
      db.sportsMember.findMany({ where: { clubId: club.id, role: 'ATHLETE' }, select: { form: true } }),
      db.clubFan.count({ where: { clubId: club.id } }),
    ])
    return { strength: clubStrength(club.sport, athletes.map((a) => a.form), fans, club.prestige), athletes: athletes.length, fans }
  }

  private async briefs(db: Db, rows: SportsClub[]): Promise<ClubBriefDto[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id)
    const [members, fans] = await Promise.all([
      db.sportsMember.findMany({ where: { clubId: { in: ids }, role: { in: ['PRESIDENT', 'ATHLETE'] } }, include: { player: playerSel } }),
      db.clubFan.groupBy({ by: ['clubId'], where: { clubId: { in: ids } }, _count: true }),
    ])
    return rows.map((c) => {
      const athletes = members.filter((m) => m.clubId === c.id && m.role === 'ATHLETE')
      const fanCount = fans.find((f) => f.clubId === c.id)?._count ?? 0
      return {
        id: c.id,
        name: c.name,
        sport: c.sport,
        status: c.status,
        president: members.find((m) => m.clubId === c.id && m.role === 'PRESIDENT')?.player ?? null,
        athletes: athletes.length,
        squadTarget: SPORT_INFO[c.sport].squad,
        fans: fanCount,
        prestige: c.prestige,
        championships: c.championships,
        strength: clubStrength(c.sport, athletes.map((a) => a.form), fanCount, c.prestige),
        createdAt: c.createdAt.toISOString(),
      }
    })
  }

  private matchDto(m: SportsMatch & { home: { id: string; name: string }; away: { id: string; name: string } }): MatchDto {
    return {
      id: m.id,
      round: m.round,
      home: m.home,
      away: m.away,
      homeScore: m.homeScore,
      awayScore: m.awayScore,
      homeStrength: m.homeStrength / 10,
      awayStrength: m.awayStrength / 10,
      forfeit: m.forfeit,
      playedAt: m.playedAt.toISOString(),
    }
  }

  private matchInclude = { home: { select: { id: true, name: true } }, away: { select: { id: true, name: true } } } as const

  // ---------------------------------------------------------------------------
  // Kulüpler
  // ---------------------------------------------------------------------------

  async list(q: { sport?: Sport; limit: number }) {
    const rows = await this.prisma.sportsClub.findMany({
      where: { status: 'ACTIVE', ...(q.sport ? { sport: q.sport } : {}) },
      orderBy: [{ prestige: 'desc' }, { championships: 'desc' }, { createdAt: 'asc' }],
      take: q.limit,
    })
    return this.briefs(this.prisma, rows)
  }

  async found(userId: string, input: Required<FoundClubInput>, client: ClientInfo): Promise<ClubDto> {
    const actor = await this.players.requireProfile(userId)
    const key = `club-found:${actor.id}:${input.idempotencyKey}`
    const id = await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id)
      const prior = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, include: { entries: { include: { account: true } } } })
      if (prior) return prior.entries.find((e) => e.account.sportsClubId)!.account.sportsClubId!
      if ((await tx.sportsMember.count({ where: { playerId: actor.id, role: 'PRESIDENT' } })) >= MAX_CLUBS_AS_PRESIDENT) {
        throw conflict('ALREADY_PRESIDENT', 'Zaten bir kulübün başkanısınız (aynı anda tek kulüp).')
      }
      const nameKey = companyNameKey(input.name)
      if (await tx.sportsClub.count({ where: { nameKey, status: 'ACTIVE' } })) throw conflict('NAME_TAKEN', 'Bu adla etkin bir kulüp zaten var.')
      const main = await this.core.playerAccount(tx, actor.id)
      const cost = BigInt(CLUB_FOUNDING_FEE + input.budget)
      if ((await this.core.lockedBalance(tx, main.id)) < cost) {
        throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Kuruluş için ${formatAkce(cost)} gerekir (harç ${formatAkce(CLUB_FOUNDING_FEE)} + bütçe ${formatAkce(input.budget)}).`)
      }
      let c: SportsClub
      try {
        c = await tx.sportsClub.create({ data: { name: input.name, nameKey, sport: input.sport, description: input.description } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('NAME_TAKEN', 'Bu adla etkin bir kulüp zaten var.')
        throw e
      }
      await tx.sportsMember.create({ data: { clubId: c.id, playerId: actor.id, role: 'PRESIDENT', status: 'ACTIVE', joinedAt: new Date() } })
      const account = await tx.account.create({ data: { ownerType: 'CLUB', sportsClubId: c.id, name: c.name } })
      await this.ledger.post(tx, {
        type: 'CLUB_FOUNDING',
        idempotencyKey: key,
        description: `${c.name} kuruluşu: bütçe ${formatAkce(input.budget)}, harç ${formatAkce(CLUB_FOUNDING_FEE)}`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -cost },
          { accountId: account.id, amount: BigInt(input.budget) },
          { accountId: await this.tax.treasuryAccountId(tx), amount: BigInt(CLUB_FOUNDING_FEE) },
        ],
      })
      await this.core.record(tx, { kind: 'club.founded', title: `${c.name} kuruldu`, body: `${actor.username} yeni bir ${SPORT_INFO[c.sport].name.toLocaleLowerCase('tr-TR')} kulübü kurdu. Kadrosu oyunculardan oluşacak.`, actorProfileId: actor.id })
      await this.audit.write({ actorUserId: userId, action: 'club.found', targetType: 'sports_club', targetId: c.id, client, meta: { budget: input.budget, sport: c.sport } }, tx)
      return c.id
    })
    return this.detail(userId, id)
  }

  async detail(userId: string, id: string): Promise<ClubDto> {
    const me = await this.players.requireProfile(userId)
    const c = await this.prisma.sportsClub.findUnique({ where: { id } })
    if (!c) throw Errors.notFound('Kulüp bulunamadı.')
    const [brief] = await this.briefs(this.prisma, [c])
    const now = new Date()
    const [members, sponsors, fanRow, myMember, matches, account] = await Promise.all([
      this.prisma.sportsMember.findMany({ where: { clubId: id }, include: { player: playerSel }, orderBy: [{ form: 'desc' }, { createdAt: 'asc' }] }),
      this.prisma.sportsSponsorship.findMany({ where: { clubId: id, endsAt: { gt: now } }, include: { company: { select: { id: true, name: true } } }, orderBy: { amount: 'desc' } }),
      this.prisma.clubFan.findUnique({ where: { playerId_sport: { playerId: me.id, sport: c.sport } }, include: { club: { select: { id: true, name: true } } } }),
      this.member(this.prisma, id, me.id),
      this.prisma.sportsMatch.findMany({ where: { OR: [{ homeId: id }, { awayId: id }] }, orderBy: { playedAt: 'desc' }, take: 10, include: this.matchInclude }),
      this.clubAccount(this.prisma, id),
    ])
    const league = await this.currentLeague(this.prisma, c.sport)
    let leagueInfo: ClubDto['league'] = null
    if (league) {
      const sorted = this.sortStandings(await this.prisma.sportsLeagueEntry.findMany({ where: { leagueId: league.id } }))
      const idx = sorted.findIndex((e) => e.clubId === id)
      if (idx >= 0) leagueInfo = { id: league.id, name: league.name, position: sorted[idx]!.played ? idx + 1 : null, points: sorted[idx]!.points }
    }
    const role = myMember?.status === 'ACTIVE' ? myMember.role : null
    const manage = role === 'PRESIDENT' || role === 'BOARD'
    const squad = members.filter((m) => m.role === 'ATHLETE')
    return {
      ...brief!,
      description: c.description,
      board: members.filter((m) => m.role === 'BOARD' && (m.status === 'ACTIVE' || manage || m.playerId === me.id)).map((m) => ({ player: m.player, status: m.status })),
      squad: squad.map((m) => ({
        player: m.player,
        form: m.form,
        contractEndsAt: m.contractEndsAt?.toISOString() ?? null,
        canTrainAt: m.playerId === me.id ? (m.lastTrainedAt ? new Date(m.lastTrainedAt.getTime() + TRAIN_COOLDOWN_HOURS * HOUR).toISOString() : now.toISOString()) : null,
        joinedAt: (m.joinedAt ?? m.createdAt).toISOString(),
      })),
      emptySlots: Math.max(0, SPORT_INFO[c.sport].squad - squad.length),
      sponsors: sponsors.map((s) => ({ id: s.id, company: s.company, label: s.label, amount: s.amount.toString(), endsAt: s.endsAt.toISOString() })),
      league: leagueInfo,
      recentMatches: matches.map((m) => this.matchDto(m)),
      budget: manage ? { number: account.number, balance: account.balance.toString() } : null,
      viewer: {
        role,
        invitedToBoard: myMember?.role === 'BOARD' && myMember.status === 'INVITED',
        isFan: fanRow?.clubId === id,
        canManage: manage && c.status === 'ACTIVE',
        isPresident: role === 'PRESIDENT',
        fanOfOtherClub: fanRow && fanRow.clubId !== id ? fanRow.club : null,
      },
    }
  }

  async mine(userId: string): Promise<MySportsDto> {
    const me = await this.players.requireProfile(userId)
    const [roles, fans] = await Promise.all([
      this.prisma.sportsMember.findMany({ where: { playerId: me.id, club: { status: 'ACTIVE' } }, include: { club: true }, orderBy: { createdAt: 'asc' } }),
      this.prisma.clubFan.findMany({ where: { playerId: me.id }, include: { club: true } }),
    ])
    const active = roles.filter((r) => r.status === 'ACTIVE')
    const invites = roles.filter((r) => r.status === 'INVITED')
    const [ab, ib, fb] = await Promise.all([this.briefs(this.prisma, active.map((r) => r.club)), this.briefs(this.prisma, invites.map((r) => r.club)), this.briefs(this.prisma, fans.map((f) => f.club))])
    return { clubs: ab.map((b, i) => ({ ...b, role: active[i]!.role })), boardInvites: ib, transfers: await this.transfers(userId), fanOf: fb }
  }

  async update(userId: string, id: string, description: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.lockClub(tx, id)
      await this.requirePresident(tx, id, me.id)
      await tx.sportsClub.update({ where: { id }, data: { description } })
      await this.audit.write({ actorUserId: userId, action: 'club.update', targetType: 'sports_club', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  /** Kulüp bütçesine para (başkan ya da yönetim kurulu, kendi hesabından). Bütçeden yalnızca transfer ve imza ücreti çıkar. */
  async deposit(userId: string, id: string, input: { amount: number; idempotencyKey: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const key = `club-deposit:${me.id}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const c = await this.lockClub(tx, id)
      await this.requireManage(tx, id, me.id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const main = await this.core.playerAccount(tx, me.id)
      if ((await this.core.lockedBalance(tx, main.id)) < BigInt(input.amount)) throw Errors.unprocessable('INSUFFICIENT_FUNDS', 'Bakiyeniz yetersiz.')
      const acc = await this.clubAccount(tx, id)
      await this.ledger.post(tx, {
        type: 'CLUB_DEPOSIT',
        idempotencyKey: key,
        description: `${c.name} bütçesine katkı`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -BigInt(input.amount) },
          { accountId: acc.id, amount: BigInt(input.amount) },
        ],
      })
      await this.audit.write({ actorUserId: userId, action: 'club.deposit', targetType: 'sports_club', targetId: id, client, meta: { amount: input.amount } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Yönetim kurulu
  // ---------------------------------------------------------------------------

  async inviteBoard(userId: string, id: string, username: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const target = await this.core.playerByName(this.prisma, username)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockClub(tx, id)
      await this.requirePresident(tx, id, me.id)
      if ((await tx.sportsMember.count({ where: { clubId: id, role: 'BOARD' } })) >= MAX_BOARD_MEMBERS) throw conflict('BOARD_FULL', `Yönetim kurulu en fazla ${MAX_BOARD_MEMBERS} kişi olabilir (davetler dahil).`)
      try {
        await tx.sportsMember.create({ data: { clubId: id, playerId: target.id, role: 'BOARD', status: 'INVITED', invitedById: me.id } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_MEMBER', 'Bu oyuncu zaten kulüpte bir görevde ya da davet edilmiş.')
        throw e
      }
      await this.core.notifyPlayer(tx, target.id, { kind: 'club.board_invite', title: `${c.name} sizi yönetim kuruluna davet etti`, body: 'Daveti kulüp sayfasından yanıtlayabilirsiniz.', data: { clubId: id } })
      await this.audit.write({ actorUserId: userId, action: 'club.board_invite', targetType: 'sports_club', targetId: id, client, meta: { player: target.id } }, tx)
    })
    return this.detail(userId, id)
  }

  async respondBoard(userId: string, id: string, accept: boolean, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockClub(tx, id)
      const m = await this.member(tx, id, me.id)
      if (!m || m.role !== 'BOARD' || m.status !== 'INVITED') throw Errors.notFound('Bekleyen bir davetiniz yok.')
      if (accept) await tx.sportsMember.update({ where: { id: m.id }, data: { status: 'ACTIVE', joinedAt: new Date() } })
      else await tx.sportsMember.delete({ where: { id: m.id } })
      await this.notifyManagers(tx, id, { kind: 'club.board_answer', title: `${me.username} yönetim kurulu davetini ${accept ? 'kabul etti' : 'reddetti'}`, body: c.name, data: { clubId: id } }, me.id)
      await this.audit.write({ actorUserId: userId, action: accept ? 'club.board_accept' : 'club.board_decline', targetType: 'sports_club', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  /** Başkan kurul üyesini/sporcuyu çıkarır ya da üye/sporcu kendisi ayrılır. Sporcunun sözleşmesi tazminatsız biter. */
  async removeMember(userId: string, id: string, playerId: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.lockClub(tx, id)
      const m = await this.member(tx, id, playerId)
      if (!m) throw Errors.notFound('Bu oyuncu kulüpte değil.')
      if (m.role === 'PRESIDENT') throw Errors.badRequest('PRESIDENT', 'Başkan kulüpten ayrılamaz.')
      if (playerId !== me.id) await this.requirePresident(tx, id, me.id)
      await tx.sportsMember.delete({ where: { id: m.id } })
      const n = { kind: 'club.member_left', title: playerId === me.id ? `${me.username} ${c.name} kulübünden ayrıldı` : `${c.name} kulübündeki göreviniz sona erdi`, body: m.role === 'ATHLETE' ? 'Sporcu sözleşmesi sona erdi.' : 'Yönetim kurulu üyeliği sona erdi.', data: { clubId: id } }
      if (playerId === me.id) await this.notifyManagers(tx, id, n, me.id)
      else await this.core.notifyPlayer(tx, playerId, n)
      await this.audit.write({ actorUserId: userId, action: 'club.member_remove', targetType: 'sports_club', targetId: id, client, meta: { player: playerId, role: m.role } }, tx)
    })
    return { ok: true }
  }

  // ---------------------------------------------------------------------------
  // Sporcu: antrenman
  // ---------------------------------------------------------------------------

  async train(userId: string) {
    const me = await this.players.requireProfile(userId)
    return this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const m = await tx.sportsMember.findFirst({ where: { playerId: me.id, role: 'ATHLETE' }, include: { club: true } })
      if (!m) throw Errors.notFound('Bir kulübün sporcusu değilsiniz.')
      const now = new Date()
      if (m.lastTrainedAt && now.getTime() - m.lastTrainedAt.getTime() < TRAIN_COOLDOWN_HOURS * HOUR) {
        const at = new Date(m.lastTrainedAt.getTime() + TRAIN_COOLDOWN_HOURS * HOUR)
        throw conflict('TRAIN_COOLDOWN', `Bir sonraki antrenman ${at.toLocaleString('tr-TR', { timeZone: 'Europe/Istanbul' })} sonrasında.`)
      }
      const form = Math.min(100, m.form + TRAIN_GAIN)
      await tx.sportsMember.update({ where: { id: m.id }, data: { form, lastTrainedAt: now } })
      return { form, gained: form - m.form, nextAt: new Date(now.getTime() + TRAIN_COOLDOWN_HOURS * HOUR).toISOString(), clubId: m.clubId }
    })
  }

  // ---------------------------------------------------------------------------
  // Transferler
  // ---------------------------------------------------------------------------

  private async transferDto(t: SportsTransfer & { club: { id: string; name: string; sport: Sport }; fromClub: { id: string; name: string } | null; player: { id: string; username: string; avatar: number } }, viewerId: string): Promise<TransferDto> {
    const open = t.status === 'PROPOSED'
    const manageBuyer = open && (await this.canManage(this.prisma, t.clubId, viewerId))
    const sellerPres = open && t.fromClubId ? (await this.member(this.prisma, t.fromClubId, viewerId))?.role === 'PRESIDENT' : false
    return {
      id: t.id,
      club: t.club,
      fromClub: t.fromClub,
      player: t.player,
      signingFee: t.signingFee.toString(),
      transferFee: t.transferFee.toString(),
      contractDays: t.contractDays,
      note: t.note,
      status: t.status,
      playerAccepted: t.playerAccepted,
      sellerAccepted: t.sellerAccepted,
      expiresAt: t.expiresAt.toISOString(),
      createdAt: t.createdAt.toISOString(),
      closedAt: t.closedAt?.toISOString() ?? null,
      viewer: {
        canAcceptAsPlayer: open && t.playerId === viewerId && !t.playerAccepted,
        canAcceptAsSeller: sellerPres && !t.sellerAccepted,
        canCancel: manageBuyer,
        canDecline: open && (t.playerId === viewerId || sellerPres),
      },
    }
  }

  private transferInclude = { club: { select: { id: true, name: true, sport: true } }, fromClub: { select: { id: true, name: true } }, player: playerSel } as const

  async transfers(userId: string): Promise<TransferDto[]> {
    const me = await this.players.requireProfile(userId)
    const managed = await this.prisma.sportsMember.findMany({ where: { playerId: me.id, status: 'ACTIVE', role: { in: ['PRESIDENT', 'BOARD'] } }, select: { clubId: true, role: true } })
    const clubIds = managed.map((m) => m.clubId)
    const presIds = managed.filter((m) => m.role === 'PRESIDENT').map((m) => m.clubId)
    const rows = await this.prisma.sportsTransfer.findMany({
      where: { OR: [{ playerId: me.id }, { clubId: { in: clubIds } }, { fromClubId: { in: presIds } }] },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 50,
      include: this.transferInclude,
    })
    return Promise.all(rows.map((t) => this.transferDto(t, me.id)))
  }

  async clubTransfers(userId: string, clubId: string) {
    const me = await this.players.requireProfile(userId)
    const rows = await this.prisma.sportsTransfer.findMany({ where: { OR: [{ clubId }, { fromClubId: clubId }], status: 'COMPLETED' }, orderBy: { closedAt: 'desc' }, take: 20, include: this.transferInclude })
    return Promise.all(rows.map((t) => this.transferDto(t, me.id)))
  }

  async offer(userId: string, clubId: string, input: Required<TransferOfferInput>, client: ClientInfo): Promise<TransferDto> {
    const me = await this.players.requireProfile(userId)
    const target = await this.core.playerByName(this.prisma, input.username)
    const id = await this.prisma.$transaction(async (tx) => {
      const current = await tx.sportsMember.findFirst({ where: { playerId: target.id, role: 'ATHLETE' } })
      await this.lockClubs(tx, clubId, ...(current ? [current.clubId] : []))
      const c = await tx.sportsClub.findUnique({ where: { id: clubId } })
      if (!c || c.status !== 'ACTIVE') throw Errors.notFound('Kulüp bulunamadı.')
      await this.requireManage(tx, clubId, me.id)
      if (current?.clubId === clubId) throw conflict('ALREADY_ATHLETE', 'Bu oyuncu zaten kulübünüzün sporcusu.')
      if (await this.member(tx, clubId, target.id)) throw conflict('ALREADY_MEMBER', 'Bu oyuncu kulübünüzde yönetici; aynı kulüpte sporcu olamaz.')
      if (!current && input.transferFee > 0) throw Errors.badRequest('NO_SELLER', 'Oyuncu bir kulübe bağlı değil; bonservis bedeli olamaz.', { transferFee: 'Serbest oyuncu için 0 olmalı' })
      if ((await tx.sportsMember.count({ where: { clubId, role: 'ATHLETE' } })) >= squadMax(c.sport)) throw conflict('SQUAD_FULL', `Kadro dolu (en fazla ${squadMax(c.sport)} sporcu).`)
      const acc = await this.clubAccount(tx, clubId)
      const need = await this.transferCost(tx, input.signingFee, input.transferFee)
      if (acc.balance < need) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Kulüp bütçesi yetersiz: teklif için ${formatAkce(need)} gerekir (vergi dahil).`)
      let t: SportsTransfer
      try {
        t = await tx.sportsTransfer.create({
          data: {
            clubId,
            fromClubId: current?.clubId ?? null,
            playerId: target.id,
            createdById: me.id,
            signingFee: BigInt(input.signingFee),
            transferFee: BigInt(input.transferFee),
            contractDays: input.contractDays,
            note: input.note,
            expiresAt: new Date(Date.now() + TRANSFER_OFFER_TTL_DAYS * DAY),
          },
        })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('OFFER_EXISTS', 'Bu oyuncuya zaten yanıt bekleyen bir teklifiniz var.')
        throw e
      }
      await this.core.notifyPlayer(tx, target.id, {
        kind: 'club.transfer_offer',
        title: `${c.name} size transfer teklifi yaptı`,
        body: `İmza ücreti ${formatAkce(input.signingFee)}, ${input.contractDays} günlük sözleşme.`,
        data: { transferId: t.id },
      })
      if (current) {
        const pres = await this.president(tx, current.clubId)
        if (pres) await this.core.notifyPlayer(tx, pres.playerId, { kind: 'club.transfer_offer', title: `${c.name}, sporcunuz ${target.username} için teklif yaptı`, body: `Bonservis bedeli ${formatAkce(input.transferFee)}. Onayınız gerekiyor.`, data: { transferId: t.id } })
      }
      await this.audit.write({ actorUserId: userId, action: 'club.transfer_offer', targetType: 'sports_transfer', targetId: t.id, client, meta: { player: target.id, signingFee: input.signingFee, transferFee: input.transferFee } }, tx)
      return t.id
    })
    return this.transfer(userId, id)
  }

  /** Teklifin kulübe toplam maliyeti: imza ücreti (brüt) + bonservis + bonservis üzerinden aktarım vergisi */
  private async transferCost(tx: Tx, signingFee: number | bigint, transferFee: number | bigint) {
    const { transferTaxBps } = await this.tax.policy(tx)
    return BigInt(signingFee) + BigInt(transferFee) + taxOf(BigInt(transferFee), transferTaxBps)
  }

  async transfer(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    const t = await this.prisma.sportsTransfer.findUnique({ where: { id }, include: this.transferInclude })
    if (!t) throw Errors.notFound('Transfer teklifi bulunamadı.')
    return this.transferDto(t, me.id)
  }

  /** Oyuncu ya da satıcı kulüp başkanı kabul eder; gereken onaylar tamamsa transfer gerçekleşir. */
  async accept(userId: string, id: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const t0 = await this.prisma.sportsTransfer.findUnique({ where: { id } })
    if (!t0) throw Errors.notFound('Transfer teklifi bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, t0.playerId)
      await this.lockClubs(tx, t0.clubId, ...(t0.fromClubId ? [t0.fromClubId] : []))
      const t = (await tx.sportsTransfer.findUnique({ where: { id } }))!
      if (t.status !== 'PROPOSED') throw conflict('NOT_OPEN', 'Bu teklif artık yanıt beklemiyor.')
      if (t.expiresAt <= new Date()) throw conflict('EXPIRED', 'Teklifin süresi doldu.')
      const asPlayer = t.playerId === me.id
      const asSeller = !!t.fromClubId && (await this.member(tx, t.fromClubId, me.id))?.role === 'PRESIDENT'
      if (!asPlayer && !asSeller) throw Errors.forbidden('Bu teklifi yalnızca oyuncu ya da satıcı kulübün başkanı kabul edebilir.')
      const data = { ...(asPlayer ? { playerAccepted: true } : {}), ...(asSeller ? { sellerAccepted: true } : {}) }
      const next = await tx.sportsTransfer.update({ where: { id }, data })
      if (next.playerAccepted && (!next.fromClubId || next.sellerAccepted)) await this.complete(tx, next, userId)
      await this.audit.write({ actorUserId: userId, action: 'club.transfer_accept', targetType: 'sports_transfer', targetId: id, client, meta: { asPlayer, asSeller } }, tx)
    })
    return this.transfer(userId, id)
  }

  private async complete(tx: Tx, t: SportsTransfer, userId: string) {
    const club = await tx.sportsClub.findUnique({ where: { id: t.clubId } })
    if (!club || club.status !== 'ACTIVE') throw conflict('CLUB_DISSOLVED', 'Alıcı kulüp kapanmış.')
    const current = await tx.sportsMember.findFirst({ where: { playerId: t.playerId, role: 'ATHLETE' } })
    if ((current?.clubId ?? null) !== t.fromClubId) throw conflict('STALE_OFFER', 'Oyuncunun kulübü teklif yapıldıktan sonra değişti; teklif geçersiz.')
    if (await this.member(tx, t.clubId, t.playerId)) throw conflict('ALREADY_MEMBER', 'Oyuncu bu kulüpte zaten bir görevde.')
    if ((await tx.sportsMember.count({ where: { clubId: t.clubId, role: 'ATHLETE' } })) >= squadMax(club.sport)) throw conflict('SQUAD_FULL', 'Alıcı kulübün kadrosu dolu.')
    const acc = await this.clubAccount(tx, t.clubId)
    const need = await this.transferCost(tx, t.signingFee, t.transferFee)
    if ((await this.core.lockedBalance(tx, acc.id)) < need) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Alıcı kulübün bütçesi yetersiz (${formatAkce(need)} gerekir).`)
    let txId: string | null = null
    const lines: LedgerLine[] = []
    let taxNote = ''
    if (t.signingFee > 0n) {
      const player = await this.core.playerAccount(tx, t.playerId)
      const inc = await this.tax.incomeLines(tx, acc.id, player.id, t.signingFee)
      lines.push(...inc.lines)
      taxNote = `imza ücreti ${formatAkce(t.signingFee)} (vergi ${formatAkce(inc.tax)})`
    }
    if (t.transferFee > 0n && t.fromClubId) {
      const { transferTaxBps } = await this.tax.policy(tx)
      const tax = taxOf(t.transferFee, transferTaxBps)
      lines.push({ accountId: acc.id, amount: -(t.transferFee + tax) }, { accountId: (await this.clubAccount(tx, t.fromClubId)).id, amount: t.transferFee })
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
    }
    const merged = mergeLines(lines)
    if (merged.length) {
      const { transaction } = await this.ledger.post(tx, {
        type: t.transferFee > 0n ? 'TRANSFER_FEE' : 'SIGNING_FEE',
        idempotencyKey: `club-transfer:${t.id}`,
        description: `${club.name} transferi${taxNote ? ': ' + taxNote : ''}${t.transferFee > 0n ? `, bonservis ${formatAkce(t.transferFee)}` : ''}`,
        initiatedByUserId: userId,
        lines: merged,
      })
      txId = transaction.id
    }
    const now = new Date()
    if (current) await tx.sportsMember.delete({ where: { id: current.id } })
    await tx.sportsMember.create({
      data: { clubId: t.clubId, playerId: t.playerId, role: 'ATHLETE', status: 'ACTIVE', form: current?.form ?? ATHLETE_START_FORM, lastTrainedAt: current?.lastTrainedAt ?? null, contractEndsAt: new Date(now.getTime() + t.contractDays * DAY), joinedAt: now },
    })
    await tx.sportsTransfer.update({ where: { id: t.id }, data: { status: 'COMPLETED', closedAt: now, transactionId: txId } })
    // Oyuncuya yapılmış diğer açık teklifler geçersizleşir
    await tx.sportsTransfer.updateMany({ where: { playerId: t.playerId, status: 'PROPOSED', id: { not: t.id } }, data: { status: 'CANCELLED', closedAt: now } })
    const player = await tx.playerProfile.findUnique({ where: { id: t.playerId }, select: { username: true } })
    const from = t.fromClubId ? await tx.sportsClub.findUnique({ where: { id: t.fromClubId }, select: { name: true } }) : null
    await this.core.record(tx, {
      kind: 'club.transfer',
      title: `${player?.username ?? 'Oyuncu'} ${club.name} kulübüne transfer oldu`,
      body: from ? `${from.name} kulübünden ${formatAkce(t.transferFee)} bonservisle.` : `Serbest oyuncu olarak, ${t.contractDays} günlük sözleşmeyle.`,
      actorProfileId: t.playerId,
    })
    await this.notifyManagers(tx, t.clubId, { kind: 'club.transfer_done', title: `Transfer tamamlandı: ${player?.username}`, body: club.name, data: { clubId: t.clubId } })
    if (t.fromClubId) await this.notifyManagers(tx, t.fromClubId, { kind: 'club.transfer_done', title: `${player?.username} kulübünüzden ayrıldı`, body: `${club.name} · bonservis ${formatAkce(t.transferFee)}`, data: { clubId: t.fromClubId } })
    await this.core.notifyPlayer(tx, t.playerId, { kind: 'club.transfer_done', title: `Artık ${club.name} sporcususunuz`, body: `${t.contractDays} günlük sözleşme.`, data: { clubId: t.clubId } })
  }

  async decline(userId: string, id: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM sports_transfers WHERE id = ${id}::uuid FOR UPDATE`
      if (!row) throw Errors.notFound('Transfer teklifi bulunamadı.')
      const t = (await tx.sportsTransfer.findUnique({ where: { id } }))!
      if (t.status !== 'PROPOSED') throw conflict('NOT_OPEN', 'Bu teklif artık yanıt beklemiyor.')
      const asSeller = !!t.fromClubId && (await this.member(tx, t.fromClubId, me.id))?.role === 'PRESIDENT'
      if (t.playerId !== me.id && !asSeller) throw Errors.forbidden('Bu teklifi yalnızca oyuncu ya da satıcı kulübün başkanı reddedebilir.')
      await tx.sportsTransfer.update({ where: { id }, data: { status: 'DECLINED', closedAt: new Date() } })
      await this.notifyManagers(tx, t.clubId, { kind: 'club.transfer_declined', title: 'Transfer teklifiniz reddedildi', body: `${me.username} reddetti.`, data: { transferId: id } })
      await this.audit.write({ actorUserId: userId, action: 'club.transfer_decline', targetType: 'sports_transfer', targetId: id, client }, tx)
    })
    return this.transfer(userId, id)
  }

  async cancel(userId: string, id: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM sports_transfers WHERE id = ${id}::uuid FOR UPDATE`
      if (!row) throw Errors.notFound('Transfer teklifi bulunamadı.')
      const t = (await tx.sportsTransfer.findUnique({ where: { id } }))!
      if (t.status !== 'PROPOSED') throw conflict('NOT_OPEN', 'Bu teklif artık yanıt beklemiyor.')
      await this.requireManage(tx, t.clubId, me.id)
      await tx.sportsTransfer.update({ where: { id }, data: { status: 'CANCELLED', closedAt: new Date() } })
      await this.core.notifyPlayer(tx, t.playerId, { kind: 'club.transfer_cancelled', title: 'Size yapılan transfer teklifi geri çekildi', body: '', data: { transferId: id } })
      await this.audit.write({ actorUserId: userId, action: 'club.transfer_cancel', targetType: 'sports_transfer', targetId: id, client }, tx)
    })
    return this.transfer(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Taraftar ve sponsorluk
  // ---------------------------------------------------------------------------

  /** Her spor dalında tek kulüp tutulabilir; başka kulübü tutuyorsa taraf değiştirir. */
  async follow(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    const c = await this.prisma.sportsClub.findUnique({ where: { id } })
    if (!c || c.status !== 'ACTIVE') throw Errors.notFound('Kulüp bulunamadı.')
    await this.prisma.clubFan.upsert({ where: { playerId_sport: { playerId: me.id, sport: c.sport } }, create: { playerId: me.id, sport: c.sport, clubId: id }, update: { clubId: id, createdAt: new Date() } })
    return this.detail(userId, id)
  }

  async unfollow(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.clubFan.deleteMany({ where: { playerId: me.id, clubId: id } })
    return this.detail(userId, id)
  }

  /** Şirket sponsorluğu: şirket kasasından kulüp bütçesine tek seferlik ödeme (aktarım vergisini şirket öder). */
  async sponsor(userId: string, id: string, input: Required<SponsorInput>, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const key = `club-sponsor:${input.companyId}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      await this.core.lockCompanies(tx, input.companyId)
      const c = await this.lockClub(tx, id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      await this.core.requireManage(tx, input.companyId, me.id)
      const company = await this.core.requireCompany(tx, input.companyId)
      if (company.status !== 'ACTIVE') throw conflict('COMPANY_DISSOLVED', 'Şirket kapanmış.')
      const from = await this.core.companyAccount(tx, input.companyId)
      const amount = BigInt(input.amount)
      const { transferTaxBps } = await this.tax.policy(tx)
      const tax = taxOf(amount, transferTaxBps)
      if ((await this.core.lockedBalance(tx, from.id)) < amount + tax) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Şirket kasası yetersiz: ${formatAkce(amount + tax)} gerekir (vergi dahil).`)
      const lines: LedgerLine[] = [
        { accountId: from.id, amount: -(amount + tax) },
        { accountId: (await this.clubAccount(tx, id)).id, amount },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      const { transaction } = await this.ledger.post(tx, { type: 'SPONSORSHIP', idempotencyKey: key, description: `${company.name} → ${c.name} sponsorluğu (${input.days} gün)`, initiatedByUserId: userId, lines })
      const now = new Date()
      await tx.sportsSponsorship.create({ data: { clubId: id, companyId: input.companyId, createdById: me.id, label: input.label, amount, startsAt: now, endsAt: new Date(now.getTime() + input.days * DAY), transactionId: transaction.id } })
      await this.notifyManagers(tx, id, { kind: 'club.sponsor', title: `${company.name} kulübünüze sponsor oldu`, body: `${formatAkce(amount)} · ${input.days} gün · "${input.label}"`, data: { clubId: id } })
      await this.core.record(tx, { kind: 'club.sponsor', title: `${company.name}, ${c.name} kulübünün sponsoru oldu`, body: `${formatAkce(amount)} değerinde ${input.days} günlük anlaşma.`, actorProfileId: me.id })
      await this.audit.write({ actorUserId: userId, action: 'club.sponsor', targetType: 'sports_club', targetId: id, client, meta: { company: input.companyId, amount: input.amount, days: input.days } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Ligler
  // ---------------------------------------------------------------------------

  private async currentLeague(db: Db, sport: Sport) {
    const season = await this.seasons.current()
    return db.sportsLeague.findUnique({ where: { seasonId_sport: { seasonId: season.id, sport } } })
  }

  /** Sezonun ligleri (yoksa açılır: her spor dalında sezon başına bir lig). */
  async ensureLeagues() {
    const season = await this.seasons.current()
    for (const sport of SPORTS) {
      await this.prisma.sportsLeague.upsert({ where: { seasonId_sport: { seasonId: season.id, sport } }, create: { seasonId: season.id, sport, name: `${SPORT_INFO[sport].leagueName} · Sezon ${season.number}` }, update: {} })
    }
    return this.prisma.sportsLeague.findMany({ where: { seasonId: season.id }, include: { champion: { select: { id: true, name: true } }, _count: { select: { entries: true } } } })
  }

  private nextMatchday(l: { status: string; lastMatchdayAt: Date | null; createdAt: Date }, clubs: number) {
    if (l.status !== 'OPEN' || clubs < 2) return null
    return new Date((l.lastMatchdayAt ?? l.createdAt).getTime() + MATCHDAY_INTERVAL_HOURS * HOUR).toISOString()
  }

  async leagues(): Promise<LeagueBriefDto[]> {
    const rows = await this.ensureLeagues()
    return SPORTS.map((s) => rows.find((r) => r.sport === s)!).map((l) => ({
      id: l.id,
      sport: l.sport,
      name: l.name,
      status: l.status,
      round: l.round,
      clubs: l._count.entries,
      nextMatchdayAt: this.nextMatchday(l, l._count.entries),
      champion: l.champion,
    }))
  }

  private sortStandings<T extends { points: number; goalsFor: number; goalsAgainst: number; joinedAt: Date }>(rows: T[]) {
    return [...rows].sort((a, b) => b.points - a.points || b.goalsFor - b.goalsAgainst - (a.goalsFor - a.goalsAgainst) || b.goalsFor - a.goalsFor || a.joinedAt.getTime() - b.joinedAt.getTime())
  }

  async league(userId: string, id: string): Promise<LeagueDto> {
    const me = await this.players.requireProfile(userId)
    const l = await this.prisma.sportsLeague.findUnique({ where: { id }, include: { season: true, champion: { select: { id: true, name: true } } } })
    if (!l) throw Errors.notFound('Lig bulunamadı.')
    const [entries, matches, managed] = await Promise.all([
      this.prisma.sportsLeagueEntry.findMany({ where: { leagueId: id }, include: { club: { select: { id: true, name: true } } } }),
      this.prisma.sportsMatch.findMany({ where: { leagueId: id }, orderBy: [{ round: 'desc' }, { playedAt: 'desc' }], take: 40, include: this.matchInclude }),
      this.prisma.sportsMember.findMany({ where: { playerId: me.id, status: 'ACTIVE', role: { in: ['PRESIDENT', 'BOARD'] }, club: { sport: l.sport, status: 'ACTIVE' } }, include: { club: { select: { id: true, name: true } } } }),
    ])
    const registered = new Set(entries.map((e) => e.clubId))
    return {
      id: l.id,
      sport: l.sport,
      name: l.name,
      status: l.status,
      round: l.round,
      clubs: entries.length,
      nextMatchdayAt: this.nextMatchday(l, entries.length),
      champion: l.champion,
      seasonNumber: l.season.number,
      standings: this.sortStandings(entries).map((e) => ({ club: e.club, played: e.played, won: e.won, drawn: e.drawn, lost: e.lost, goalsFor: e.goalsFor, goalsAgainst: e.goalsAgainst, points: e.points })),
      matches: matches.map((m) => this.matchDto(m)),
      viewer: { registrableClubs: l.status === 'OPEN' ? managed.filter((m) => !registered.has(m.clubId)).map((m) => m.club) : [] },
    }
  }

  async register(userId: string, leagueId: string, clubId: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:league:' + leagueId}))`
      const c = await this.lockClub(tx, clubId)
      await this.requireManage(tx, clubId, me.id)
      const l = await tx.sportsLeague.findUnique({ where: { id: leagueId } })
      if (!l) throw Errors.notFound('Lig bulunamadı.')
      if (l.status !== 'OPEN') throw conflict('LEAGUE_FINISHED', 'Bu lig sona erdi.')
      if (l.sport !== c.sport) throw Errors.badRequest('WRONG_SPORT', 'Kulübün spor dalı bu lige uymuyor.')
      try {
        await tx.sportsLeagueEntry.create({ data: { leagueId, clubId } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_REGISTERED', 'Kulüp bu lige zaten kayıtlı.')
        throw e
      }
      await this.core.record(tx, { kind: 'league.registered', title: `${c.name}, ${l.name} kaydını yaptırdı`, body: '', actorProfileId: me.id })
      await this.audit.write({ actorUserId: userId, action: 'league.register', targetType: 'sports_league', targetId: leagueId, client, meta: { club: clubId } }, tx)
    })
    return this.league(userId, leagueId)
  }

  // ---------------------------------------------------------------------------
  // Otomatik hesaplama: maç günü, form erimesi, süre dolumları, lig bitişi
  // ---------------------------------------------------------------------------

  /** Zamanı gelen liglerde maç gününü oynatır. `force` testler için süre beklemesini atlar. */
  async runDueMatchdays(force = false) {
    const leagues = await this.ensureLeagues()
    let played = 0
    for (const l of leagues) {
      if (l.status !== 'OPEN' || l._count.entries < 2) continue
      const due = (l.lastMatchdayAt ?? l.createdAt).getTime() + MATCHDAY_INTERVAL_HOURS * HOUR <= Date.now()
      if (!force && !due) continue
      if (await this.playMatchday(l.id)) played++
    }
    return played
  }

  async playMatchday(leagueId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:league:' + leagueId}))`
      const l = await tx.sportsLeague.findUnique({ where: { id: leagueId } })
      if (!l || l.status !== 'OPEN') return false
      const entries = await tx.sportsLeagueEntry.findMany({ where: { leagueId, club: { status: 'ACTIVE' } }, orderBy: [{ joinedAt: 'asc' }, { clubId: 'asc' }] })
      const pairs = roundPairings(entries.map((e) => e.clubId), l.round)
      if (!pairs.length) return false
      await this.lockClubs(tx, ...pairs.flat())
      const clubs = await tx.sportsClub.findMany({ where: { id: { in: pairs.flat() } } })
      const results: string[] = []
      for (const [homeId, awayId] of pairs) {
        const home = clubs.find((c) => c.id === homeId)!
        const away = clubs.find((c) => c.id === awayId)!
        const hs = await this.strengthOf(tx, home)
        const as = await this.strengthOf(tx, away)
        let score: { home: number; away: number }
        let forfeit = false
        if (!hs.athletes && !as.athletes) {
          results.push(`${home.name} – ${away.name}: iki kulübün de sporcusu yok, maç oynanmadı`)
          continue
        } else if (!hs.athletes || !as.athletes) {
          forfeit = true
          score = forfeitScore(l.sport, !hs.athletes)
        } else score = simulateMatch(l.sport, hs.strength, as.strength, cryptoRand)
        await tx.sportsMatch.create({ data: { leagueId, round: l.round + 1, homeId, awayId, homeScore: score.home, awayScore: score.away, homeStrength: Math.round(hs.strength * 10), awayStrength: Math.round(as.strength * 10), forfeit } })
        for (const [cid, own, other] of [[homeId, score.home, score.away], [awayId, score.away, score.home]] as const) {
          const pts = matchPoints(own, other)
          await tx.sportsLeagueEntry.update({
            where: { leagueId_clubId: { leagueId, clubId: cid } },
            data: { played: { increment: 1 }, won: { increment: pts === 3 ? 1 : 0 }, drawn: { increment: pts === 1 ? 1 : 0 }, lost: { increment: pts === 0 ? 1 : 0 }, goalsFor: { increment: own }, goalsAgainst: { increment: other }, points: { increment: pts } },
          })
          const delta = pts === 3 ? PRESTIGE_WIN : pts === 1 ? PRESTIGE_DRAW : PRESTIGE_LOSS
          await tx.$executeRaw`UPDATE sports_clubs SET prestige = GREATEST(0, prestige + ${delta}::int) WHERE id = ${cid}::uuid`
        }
        results.push(`${home.name} ${score.home}–${score.away} ${away.name}${forfeit ? ' (hükmen)' : ''}`)
      }
      // Form erimesi: maç gününde ligdeki tüm kulüplerin sporcuları (bay geçen dahil)
      await tx.$executeRaw`UPDATE sports_members SET form = GREATEST(0, form - ${DAILY_FORM_DECAY}::int) WHERE role = 'ATHLETE' AND club_id = ANY(${entries.map((e) => e.clubId)}::uuid[])`
      await tx.sportsLeague.update({ where: { id: leagueId }, data: { round: { increment: 1 }, lastMatchdayAt: new Date() } })
      await this.core.record(tx, { kind: 'league.matchday', title: `${l.name}: ${l.round + 1}. hafta sonuçları`, body: results.join(' · ').slice(0, 500), data: { leagueId } })
      return true
    })
  }

  /** Süresi dolan transfer teklifleri ve sporcu sözleşmeleri */
  async sweep() {
    const now = new Date()
    const offers = await this.prisma.sportsTransfer.updateMany({ where: { status: 'PROPOSED', expiresAt: { lte: now } }, data: { status: 'EXPIRED', closedAt: now } })
    const ended = await this.prisma.sportsMember.findMany({ where: { role: 'ATHLETE', contractEndsAt: { lte: now } }, include: { club: { select: { name: true } } } })
    for (const m of ended) {
      await this.prisma.$transaction(async (tx) => {
        await this.lockClubs(tx, m.clubId)
        const r = await tx.sportsMember.deleteMany({ where: { id: m.id, contractEndsAt: { lte: now } } })
        if (!r.count) return
        const n = { kind: 'club.contract_ended', title: `Sporcu sözleşmesi sona erdi: ${m.club.name}`, body: 'Yeni bir sözleşme için transfer teklifi yapılabilir.', data: { clubId: m.clubId } }
        await this.core.notifyPlayer(tx, m.playerId, n)
        await this.notifyManagers(tx, m.clubId, n)
      })
    }
    return offers.count + ended.length
  }

  /** Sezonu biten ligler: lider şampiyon olur (puan, averaj, atılan; eşitlikte erken kayıt). Para ödülü yok (Aşama 11). */
  async finishEndedLeagues(now = new Date()) {
    const due = await this.prisma.sportsLeague.findMany({ where: { status: 'OPEN', season: { OR: [{ status: { not: 'ACTIVE' } }, { endsAt: { lte: now } }] } } })
    for (const l of due) await this.finishLeague(l.id)
    return due.length
  }

  async finishLeague(leagueId: string) {
    return this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:league:' + leagueId}))`
      const l = await tx.sportsLeague.findUnique({ where: { id: leagueId } })
      if (!l || l.status !== 'OPEN') return null
      const entries = this.sortStandings(await tx.sportsLeagueEntry.findMany({ where: { leagueId, played: { gt: 0 } }, include: { club: true } }))
      const champ = entries[0]?.club ?? null
      await tx.sportsLeague.update({ where: { id: leagueId }, data: { status: 'FINISHED', finishedAt: new Date(), championId: champ?.id ?? null } })
      if (champ) {
        await tx.sportsClub.update({ where: { id: champ.id }, data: { championships: { increment: 1 }, prestige: { increment: CHAMPION_PRESTIGE } } })
        await this.core.record(tx, { kind: 'club.champion', title: `${champ.name} şampiyon oldu!`, body: `${l.name} ${entries[0]!.points} puanla tamamlandı. Kulüp ${CHAMPION_PRESTIGE} prestij kazandı.`, importance: 3, data: { leagueId, clubId: champ.id } })
        const members = await tx.sportsMember.findMany({ where: { clubId: champ.id, status: 'ACTIVE' }, select: { playerId: true } })
        for (const m of members) await this.core.notifyPlayer(tx, m.playerId, { kind: 'club.champion', title: `${champ.name} şampiyon!`, body: l.name, data: { clubId: champ.id } })
      }
      return champ?.id ?? null
    })
  }
}
