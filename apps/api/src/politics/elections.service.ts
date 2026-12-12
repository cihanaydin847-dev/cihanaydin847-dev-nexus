import { Injectable, Logger } from '@nestjs/common'
import {
  CANDIDACY_FEE,
  ELECTION_KINDS,
  ELECTION_KIND_INFO,
  OFFICE_INFO,
  PARLIAMENT_SEATS,
  VOTER_MIN_CITIZEN_HOURS,
  dhondt,
  electionPhase,
  electionSchedule,
  formatAkce,
  type CandidateDto,
  type ElectionBriefDto,
  type ElectionDto,
  type ElectionKind,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import { CompanyCoreService } from '../companies/company-core.service.js'
import { assertNoPersonalData } from '../media/media.service.js'
import type { Election } from '../generated/prisma/client.js'
import { PoliticsCoreService, partyBadgeSel, playerSel } from './politics-core.service.js'

type Db = Tx | PrismaService
const conflict = Errors.conflict

/**
 * SEÇİMLER — her sezon üç seçim: milletvekili genel seçimi (parti listeleri, D'Hondt), valilik ve Merkez Bankası
 * Başkanlığı (doğrudan oy). Takvim sezon günlerine bağlıdır. Oy gizlidir: makbuz (kim oy kullandı) ile oy (neye)
 * ayrı tablolarda, aynı işlemde yazılır; oy satırında seçmen kimliği ve zaman yoktur. Bir oyuncu bir seçimde tek oy
 * kullanır (birincil anahtar). Sayım sunucuda, oy verme kapanınca bir kez yapılır.
 */
@Injectable()
export class ElectionsService {
  private readonly log = new Logger('Seçim')
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CompanyCoreService,
    private readonly pol: PoliticsCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly players: PlayersService,
    private readonly seasons: SeasonsService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Takvim
  // ---------------------------------------------------------------------------

  /** Etkin sezonun üç seçimini oluşturur (yoksa). */
  async ensureElections() {
    const season = await this.seasons.current()
    const sched = electionSchedule(new Date(season.startsAt))
    let created = 0
    for (const kind of ELECTION_KINDS) {
      try {
        const r = await this.prisma.election.createMany({ data: [{ seasonId: season.id, kind, seats: kind === 'PARLIAMENT' ? PARLIAMENT_SEATS : null, ...sched }], skipDuplicates: true })
        created += r.count
      } catch (e) {
        if (!isUniqueViolation(e)) throw e
      }
    }
    return created
  }

  private async lockElection(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:election:' + id}))`
    const e = await tx.election.findUnique({ where: { id } })
    if (!e) throw Errors.notFound('Seçim bulunamadı.')
    return e
  }

  private brief(e: Election & { _count?: { candidates: number } }, candidates: number): ElectionBriefDto {
    return {
      id: e.id,
      kind: e.kind,
      name: ELECTION_KIND_INFO[e.kind].name,
      phase: electionPhase(e),
      candidacyOpensAt: e.candidacyOpensAt.toISOString(),
      votingOpensAt: e.votingOpensAt.toISOString(),
      votingClosesAt: e.votingClosesAt.toISOString(),
      countedAt: e.countedAt?.toISOString() ?? null,
      candidates,
      turnout: e.turnout,
    }
  }

  async list(): Promise<ElectionBriefDto[]> {
    await this.ensureElections()
    const season = await this.seasons.current()
    const rows = await this.prisma.election.findMany({ where: { seasonId: season.id } })
    const counts = await this.prisma.electionCandidate.groupBy({ by: ['electionId'], where: { electionId: { in: rows.map((r) => r.id) }, status: 'ACTIVE' }, _count: true })
    const order = (k: ElectionKind) => ELECTION_KINDS.indexOf(k)
    return rows.sort((a, b) => order(a.kind) - order(b.kind)).map((e) => this.brief(e, counts.find((c) => c.electionId === e.id)?._count ?? 0))
  }

  // ---------------------------------------------------------------------------
  // Ayrıntı
  // ---------------------------------------------------------------------------

  async detail(userId: string, id: string): Promise<ElectionDto> {
    const me = await this.players.requireProfile(userId)
    const e = await this.prisma.election.findUnique({ where: { id } })
    if (!e) throw Errors.notFound('Seçim bulunamadı.')
    const phase = electionPhase(e)
    const [cands, ballot, membership, results, endorsements, ownOutlets, editorOf, otherCandidacy] = await Promise.all([
      this.prisma.electionCandidate.findMany({ where: { electionId: id }, include: { player: playerSel, party: partyBadgeSel }, orderBy: [{ partyId: 'asc' }, { listRank: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.electionBallot.findUnique({ where: { electionId_voterId: { electionId: id, voterId: me.id } } }),
      this.pol.partyOf(this.prisma, me.id),
      e.kind === 'PARLIAMENT' && e.countedAt ? this.prisma.electionPartyResult.findMany({ where: { electionId: id }, include: { party: partyBadgeSel }, orderBy: [{ seats: 'desc' }, { votes: 'desc' }] }) : Promise.resolve(null),
      this.prisma.electionEndorsement.findMany({ where: { electionId: id }, include: { candidate: { include: { player: playerSel } } }, orderBy: { updatedAt: 'desc' } }),
      this.prisma.mediaOutlet.findMany({ where: { ownerId: me.id, status: 'ACTIVE' }, select: { id: true, name: true } }),
      this.prisma.mediaStaff.findMany({ where: { playerId: me.id, status: 'ACTIVE', role: 'EDITOR', outlet: { status: 'ACTIVE' } }, select: { outlet: { select: { id: true, name: true } } } }),
      this.prisma.electionCandidate.findFirst({ where: { playerId: me.id, electionId: { not: id }, status: 'ACTIVE', election: { seasonId: e.seasonId } }, select: { election: { select: { kind: true } } } }),
    ])
    const outletIds = [...new Set([...ownOutlets.map((o) => o.id), ...editorOf.map((s) => s.outlet.id)])]
    const outletNames = new Map([...ownOutlets.map((o) => [o.id, o.name] as const), ...editorOf.map((s) => [s.outlet.id, s.outlet.name] as const)])
    const endorsementOutlets = await this.prisma.mediaOutlet.findMany({ where: { id: { in: endorsements.map((x) => x.outletId) } }, select: { id: true, name: true } })
    const endorsedParties = await this.prisma.politicalParty.findMany({ where: { id: { in: endorsements.flatMap((x) => (x.partyId ? [x.partyId] : [])) } }, select: { id: true, abbreviation: true } })

    const counted = !!e.countedAt
    const toDto = (c: (typeof cands)[number]): CandidateDto => ({
      id: c.id,
      player: c.player,
      party: c.party,
      listRank: c.listRank,
      platform: c.platform,
      status: c.status,
      votes: counted ? c.votes : null,
      elected: c.elected,
    })
    const visible = cands.filter((c) => c.status === 'ACTIVE' || c.playerId === me.id || (counted && c.elected))
    const mine = cands.find((c) => c.playerId === me.id) ?? null

    // Seçmen ve aday uygunluğu
    const eligible = this.pol.citizenEligible(me.joinedAt, e.votingOpensAt)
    let voteBlockedReason: string | null = null
    if (phase !== 'VOTING') voteBlockedReason = phase === 'COUNTED' || phase === 'COUNTING' ? 'Oy verme sona erdi.' : 'Oy verme henüz başlamadı.'
    else if (ballot) voteBlockedReason = 'Bu seçimde oyunuzu kullandınız.'
    else if (!eligible) voteBlockedReason = `Oy kullanmak için vatandaşlığın oy verme başlamadan en az ${VOTER_MIN_CITIZEN_HOURS} saat önce alınmış olması gerekir.`

    const activeParty = membership?.status === 'ACTIVE' ? membership.party : null
    let registerBlockedReason: string | null = null
    if (phase !== 'CANDIDACY') registerBlockedReason = phase === 'SCHEDULED' ? 'Adaylık başvuruları henüz açılmadı.' : 'Adaylık başvuruları kapandı.'
    else if (mine && mine.status === 'ACTIVE') registerBlockedReason = 'Bu seçimde zaten adaysınız.'
    else if (mine) registerBlockedReason = 'Bu seçimdeki adaylığınız sona erdi; yeniden başvurulamaz.'
    else if (otherCandidacy) registerBlockedReason = `Bu sezon ${ELECTION_KIND_INFO[otherCandidacy.election.kind].name.toLocaleLowerCase('tr-TR')} adayısınız; bir sezonda tek seçime girilebilir.`
    else if (!eligible) registerBlockedReason = `Aday olmak için vatandaşlığın oy verme başlamadan en az ${VOTER_MIN_CITIZEN_HOURS} saat önce alınmış olması gerekir.`
    else if (e.kind === 'PARLIAMENT' && !activeParty) registerBlockedReason = 'Milletvekili adayı olmak için bir partinin etkin üyesi olmalısınız.'
    else if (e.kind === 'CENTRAL_BANK' && membership) registerBlockedReason = 'Merkez Bankası Başkanı adayları bir partiye üye olamaz (başvuru dahil).'

    const parties =
      e.kind === 'PARLIAMENT'
        ? [...new Map(cands.filter((c) => c.status === 'ACTIVE' && c.party).map((c) => [c.party!.id, c.party!])).values()].map((p) => ({
            ...p,
            candidates: cands.filter((c) => c.status === 'ACTIVE' && c.partyId === p.id).length,
          }))
        : []
    const totalVotes = results?.reduce((s, r) => s + r.votes, 0) ?? 0
    const filledSeats = results?.reduce((s, r) => s + r.seats, 0) ?? 0
    const eligibleCitizens = await this.prisma.playerProfile.count({ where: { joinedAt: { lte: new Date(e.votingOpensAt.getTime() - VOTER_MIN_CITIZEN_HOURS * 3_600_000) } } })
    const endorsedBy = new Set(endorsements.map((x) => x.outletId))
    return {
      ...this.brief(e, cands.filter((c) => c.status === 'ACTIVE').length),
      text: ELECTION_KIND_INFO[e.kind].text,
      seats: e.seats,
      eligibleCitizens,
      list: visible.map(toDto),
      parties,
      results: results
        ? results.map((r) => ({ party: r.party, votes: r.votes, seats: r.seats, percent: totalVotes ? ((r.votes * 100) / totalVotes).toFixed(1) : '0.0' }))
        : null,
      vacantSeats: e.kind === 'PARLIAMENT' && counted ? (e.seats ?? 0) - filledSeats : null,
      endorsements: endorsements.map((x) => ({
        outlet: endorsementOutlets.find((o) => o.id === x.outletId) ?? { id: x.outletId, name: '—' },
        party: x.partyId ? (endorsedParties.find((p) => p.id === x.partyId) ?? null) : null,
        candidate: x.candidate ? x.candidate.player : null,
        note: x.note,
      })),
      viewer: {
        voted: !!ballot,
        canVote: voteBlockedReason === null,
        voteBlockedReason,
        candidacy: mine ? toDto(mine) : null,
        canRegister: registerBlockedReason === null,
        registerBlockedReason,
        managesListOf: e.kind === 'PARLIAMENT' && activeParty && membership?.role === 'CHAIR' && phase === 'CANDIDACY' ? activeParty.id : null,
        outlets: phase === 'CANDIDACY' || phase === 'VOTING' ? outletIds.map((oid) => ({ id: oid, name: outletNames.get(oid)!, endorsed: endorsedBy.has(oid) })) : [],
      },
    }
  }

  // ---------------------------------------------------------------------------
  // Adaylık
  // ---------------------------------------------------------------------------

  async register(userId: string, id: string, input: { platform: string; idempotencyKey: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const key = `candidacy:${id}:${me.id}`
    assertNoPersonalData(input.platform)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const e = await this.lockElection(tx, id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      if (electionPhase(e) !== 'CANDIDACY') throw conflict('NOT_CANDIDACY_PHASE', 'Adaylık başvuruları şu anda açık değil.')
      if (!this.pol.citizenEligible(me.joinedAt, e.votingOpensAt)) throw Errors.forbidden(`Aday olmak için vatandaşlığın oy verme başlamadan en az ${VOTER_MIN_CITIZEN_HOURS} saat önce alınmış olması gerekir.`)
      if (await tx.electionCandidate.count({ where: { playerId: me.id, electionId: id } })) throw conflict('ALREADY_CANDIDATE', 'Bu seçime zaten başvurdunuz.')
      if (await tx.electionCandidate.count({ where: { playerId: me.id, status: 'ACTIVE', election: { seasonId: e.seasonId } } })) {
        throw conflict('ONE_ELECTION_PER_SEASON', 'Bir sezonda yalnızca bir seçimde aday olunabilir.')
      }
      const membership = await this.pol.partyOf(tx, me.id)
      let partyId: string | null = null
      let listRank: number | null = null
      if (e.kind === 'PARLIAMENT') {
        if (membership?.status !== 'ACTIVE') throw conflict('PARTY_REQUIRED', 'Milletvekili adayı olmak için bir partinin etkin üyesi olmalısınız.')
        partyId = membership.partyId
        const last = await tx.electionCandidate.aggregate({ where: { electionId: id, partyId, status: 'ACTIVE' }, _max: { listRank: true } })
        listRank = (last._max.listRank ?? 0) + 1
      } else if (e.kind === 'CENTRAL_BANK') {
        if (membership) throw conflict('PARTISAN', 'Merkez Bankası Başkanı adayları bir partiye üye olamaz.')
      } else if (membership?.status === 'ACTIVE') {
        partyId = membership.partyId
      }
      const acct = await this.core.playerAccount(tx, me.id)
      if ((await this.core.lockedBalance(tx, acct.id)) < BigInt(CANDIDACY_FEE)) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Adaylık ücreti ${formatAkce(CANDIDACY_FEE)}.`)
      await tx.electionCandidate.create({ data: { electionId: id, playerId: me.id, partyId, listRank, platform: input.platform } })
      await this.ledger.post(tx, {
        type: 'CANDIDACY_FEE',
        idempotencyKey: key,
        description: `${ELECTION_KIND_INFO[e.kind].name}: adaylık ücreti`,
        initiatedByUserId: userId,
        lines: [
          { accountId: acct.id, amount: -BigInt(CANDIDACY_FEE) },
          { accountId: await this.tax.treasuryAccountId(tx), amount: BigInt(CANDIDACY_FEE) },
        ],
      })
      await this.audit.write({ actorUserId: userId, action: 'election.register', targetType: 'election', targetId: id, client, meta: { partyId } }, tx)
    })
    return this.detail(userId, id)
  }

  /** Aday listesindeki sıraları 1'den başlayarak boşluksuz yeniden yazar. */
  private async compactRanks(tx: Tx, electionId: string, partyId: string, order?: string[]) {
    const rows = await tx.electionCandidate.findMany({ where: { electionId, partyId, status: 'ACTIVE' }, orderBy: [{ listRank: 'asc' }, { createdAt: 'asc' }], select: { id: true } })
    const ids = order ?? rows.map((r) => r.id)
    await tx.electionCandidate.updateMany({ where: { electionId, partyId, status: 'ACTIVE' }, data: { listRank: null } })
    for (const [i, cid] of ids.entries()) await tx.electionCandidate.update({ where: { id: cid }, data: { listRank: i + 1 } })
  }

  async withdraw(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const e = await this.lockElection(tx, id)
      if (electionPhase(e) !== 'CANDIDACY') throw conflict('NOT_CANDIDACY_PHASE', 'Adaylıktan yalnızca başvuru döneminde çekilinebilir.')
      const c = await tx.electionCandidate.findUnique({ where: { electionId_playerId: { electionId: id, playerId: me.id } } })
      if (!c || c.status !== 'ACTIVE') throw Errors.notFound('Etkin adaylığınız yok.')
      await tx.electionCandidate.update({ where: { id: c.id }, data: { status: 'WITHDRAWN', listRank: null } })
      if (c.partyId && e.kind === 'PARLIAMENT') await this.compactRanks(tx, id, c.partyId)
    })
    return this.detail(userId, id)
  }

  /** Genel başkan parti listesinin sırasını belirler (adaylık döneminde). */
  async reorder(userId: string, id: string, candidateIds: string[]) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const e = await this.lockElection(tx, id)
      const { partyId } = await this.requireListManager(tx, e, me.id)
      const current = await tx.electionCandidate.findMany({ where: { electionId: id, partyId, status: 'ACTIVE' }, select: { id: true } })
      const set = new Set(current.map((c) => c.id))
      if (candidateIds.length !== set.size || new Set(candidateIds).size !== set.size || candidateIds.some((c) => !set.has(c))) {
        throw Errors.badRequest('LIST_MISMATCH', 'Sıralama listedeki bütün adayları tam bir kez içermeli.')
      }
      await this.compactRanks(tx, id, partyId, candidateIds)
    })
    return this.detail(userId, id)
  }

  async removeCandidate(userId: string, id: string, candidateId: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const e = await this.lockElection(tx, id)
      const { partyId, partyName } = await this.requireListManager(tx, e, me.id)
      const c = await tx.electionCandidate.findUnique({ where: { id: candidateId } })
      if (!c || c.electionId !== id || c.partyId !== partyId || c.status !== 'ACTIVE') throw Errors.notFound('Aday bulunamadı.')
      await tx.electionCandidate.update({ where: { id: c.id }, data: { status: 'REMOVED', listRank: null } })
      await this.compactRanks(tx, id, partyId)
      if (c.playerId !== me.id) await this.core.notifyPlayer(tx, c.playerId, { kind: 'election.removed', title: `${partyName} listesinden çıkarıldınız`, body: 'Genel başkan adaylığınızı listeden çıkardı (adaylık ücreti iade edilmez).', data: { electionId: id } })
      await this.audit.write({ actorUserId: userId, action: 'election.candidate.remove', targetType: 'election', targetId: id, client, meta: { candidateId } }, tx)
    })
    return this.detail(userId, id)
  }

  private async requireListManager(tx: Tx, e: Election, playerId: string) {
    if (e.kind !== 'PARLIAMENT') throw Errors.badRequest('NO_LIST', 'Bu seçimde parti listesi yok.')
    if (electionPhase(e) !== 'CANDIDACY') throw conflict('NOT_CANDIDACY_PHASE', 'Liste yalnızca adaylık döneminde düzenlenebilir.')
    const m = await this.pol.partyOf(tx, playerId)
    if (m?.status !== 'ACTIVE' || m.role !== 'CHAIR') throw Errors.forbidden('Listeyi yalnızca partinin genel başkanı düzenleyebilir.')
    return { partyId: m.partyId, partyName: m.party.name }
  }

  // ---------------------------------------------------------------------------
  // Oy verme
  // ---------------------------------------------------------------------------

  async vote(userId: string, id: string, input: { partyId?: string; candidateId?: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const e = await this.lockElection(tx, id)
      if (electionPhase(e) !== 'VOTING') throw conflict('NOT_VOTING_PHASE', 'Bu seçimde şu anda oy verilemez.')
      if (!this.pol.citizenEligible(me.joinedAt, e.votingOpensAt)) throw Errors.forbidden(`Oy kullanmak için vatandaşlığın oy verme başlamadan en az ${VOTER_MIN_CITIZEN_HOURS} saat önce alınmış olması gerekir.`)
      if (e.kind === 'PARLIAMENT') {
        if (!input.partyId) throw Errors.badRequest('PARTY_REQUIRED', 'Meclis seçiminde bir partiye oy verilir.')
        const n = await tx.electionCandidate.count({ where: { electionId: id, partyId: input.partyId, status: 'ACTIVE' } })
        if (!n) throw Errors.badRequest('INVALID_CHOICE', 'Bu partinin listesi yok.')
      } else {
        if (!input.candidateId) throw Errors.badRequest('CANDIDATE_REQUIRED', 'Bu seçimde bir adaya oy verilir.')
        const c = await tx.electionCandidate.findUnique({ where: { id: input.candidateId } })
        if (!c || c.electionId !== id || c.status !== 'ACTIVE') throw Errors.badRequest('INVALID_CHOICE', 'Geçersiz aday.')
      }
      try {
        await tx.electionBallot.create({ data: { electionId: id, voterId: me.id } })
      } catch (err) {
        if (isUniqueViolation(err)) throw conflict('ALREADY_VOTED', 'Bu seçimde oyunuzu zaten kullandınız.')
        throw err
      }
      await tx.vote.create({ data: e.kind === 'PARLIAMENT' ? { electionId: id, partyId: input.partyId! } : { electionId: id, candidateId: input.candidateId! } })
      await tx.election.update({ where: { id }, data: { turnout: { increment: 1 } } })
      // Denetim kaydı oyun içeriğini (kime oy verildiğini) tutmaz
      await this.audit.write({ actorUserId: userId, action: 'election.vote', targetType: 'election', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Medya desteği
  // ---------------------------------------------------------------------------

  async endorse(userId: string, id: string, input: { outletId: string; partyId?: string; candidateId?: string; note: string }) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.note)
    await this.prisma.$transaction(async (tx) => {
      const e = await this.lockElection(tx, id)
      const phase = electionPhase(e)
      if (phase !== 'CANDIDACY' && phase !== 'VOTING') throw conflict('NOT_OPEN', 'Destek açıklaması adaylık ve oy verme dönemlerinde yapılabilir.')
      await this.requireOutletVoice(tx, input.outletId, me.id)
      if (e.kind === 'PARLIAMENT') {
        if (!input.partyId) throw Errors.badRequest('PARTY_REQUIRED', 'Meclis seçiminde bir parti desteklenir.')
        if (!(await tx.electionCandidate.count({ where: { electionId: id, partyId: input.partyId, status: 'ACTIVE' } }))) throw Errors.badRequest('INVALID_CHOICE', 'Bu partinin listesi yok.')
      } else {
        const c = input.candidateId ? await tx.electionCandidate.findUnique({ where: { id: input.candidateId } }) : null
        if (!c || c.electionId !== id || c.status !== 'ACTIVE') throw Errors.badRequest('INVALID_CHOICE', 'Geçersiz aday.')
      }
      const data = { partyId: e.kind === 'PARLIAMENT' ? input.partyId! : null, candidateId: e.kind === 'PARLIAMENT' ? null : input.candidateId!, note: input.note, createdById: me.id }
      await tx.electionEndorsement.upsert({ where: { electionId_outletId: { electionId: id, outletId: input.outletId } }, create: { electionId: id, outletId: input.outletId, ...data }, update: data })
      const outlet = await tx.mediaOutlet.findUniqueOrThrow({ where: { id: input.outletId }, select: { name: true } })
      await this.core.record(tx, { kind: 'election.endorsement', title: `${outlet.name} seçimde tarafını açıkladı`, body: `${ELECTION_KIND_INFO[e.kind].name}${input.note ? `: “${input.note}”` : ''}`, actorProfileId: me.id, data: { electionId: id } })
    })
    return this.detail(userId, id)
  }

  async unendorse(userId: string, id: string, outletId: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const e = await this.lockElection(tx, id)
      if (e.countedAt) throw conflict('COUNTED', 'Seçim sonuçlandı.')
      await this.requireOutletVoice(tx, outletId, me.id)
      await tx.electionEndorsement.deleteMany({ where: { electionId: id, outletId } })
    })
    return this.detail(userId, id)
  }

  private async requireOutletVoice(db: Db, outletId: string, playerId: string) {
    const o = await db.mediaOutlet.findUnique({ where: { id: outletId } })
    if (!o || o.status !== 'ACTIVE') throw Errors.notFound('Yayın kuruluşu bulunamadı.')
    if (o.ownerId === playerId) return o
    const s = await db.mediaStaff.findUnique({ where: { outletId_playerId: { outletId, playerId } } })
    if (s?.status === 'ACTIVE' && s.role === 'EDITOR') return o
    throw Errors.forbidden('Kuruluş adına destek açıklamasını sahibi ya da editörü yapabilir.')
  }

  // ---------------------------------------------------------------------------
  // Sayım
  // ---------------------------------------------------------------------------

  async countDue(now = new Date()) {
    const due = await this.prisma.election.findMany({ where: { countedAt: null, votingClosesAt: { lte: now } }, select: { id: true } })
    for (const d of due) await this.count(d.id)
    return due.length
  }

  async count(id: string) {
    await this.prisma.$transaction(
      async (tx) => {
        await this.pol.lockPolitics(tx)
        const e = await this.lockElection(tx, id)
        if (e.countedAt || e.votingClosesAt > new Date()) return
        if (e.kind === 'PARLIAMENT') await this.countParliament(tx, e)
        else await this.countSingle(tx, e)
        await tx.election.update({ where: { id }, data: { countedAt: new Date() } })
      },
      { timeout: 30_000 },
    )
    this.log.log(`seçim sayıldı: ${id}`)
  }

  private async countParliament(tx: Tx, e: Election) {
    const seats = e.seats ?? PARLIAMENT_SEATS
    const tallies = await tx.vote.groupBy({ by: ['partyId'], where: { electionId: e.id }, _count: true })
    const lists = await tx.electionCandidate.findMany({ where: { electionId: e.id, status: 'ACTIVE' }, orderBy: [{ listRank: 'asc' }, { createdAt: 'asc' }], include: { player: playerSel } })
    const partyIds = [...new Set(lists.map((c) => c.partyId!).filter(Boolean))]
    const parties = partyIds
      .map((pid) => ({ id: pid, votes: tallies.find((t) => t.partyId === pid)?._count ?? 0, cap: lists.filter((c) => c.partyId === pid).length }))
      .sort((a, b) => b.votes - a.votes)
    const won = dhondt(parties, seats)

    // Eski meclis ve hükümet sona erer; açık oylamalar düşer
    await this.pol.endTerms(tx, { office: { in: ['MP', 'SPEAKER', 'PRIME_MINISTER', 'MINISTER_ECONOMY', 'MINISTER_MEDIA', 'MINISTER_SPORTS', 'MINISTER_PUBLIC_WORKS'] } }, 'ELECTION')
    await tx.law.updateMany({ where: { status: 'VOTING' }, data: { status: 'VOID', statusNote: 'Yeni meclis seçildi.', decidedAt: new Date() } })

    let seatNo = 0
    const names: string[] = []
    for (const p of parties) {
      const n = won.get(p.id) ?? 0
      await tx.electionPartyResult.create({ data: { electionId: e.id, partyId: p.id, votes: p.votes, seats: n } })
      const elected = lists.filter((c) => c.partyId === p.id).slice(0, n)
      for (const c of elected) {
        seatNo++
        await tx.electionCandidate.update({ where: { id: c.id }, data: { elected: true } })
        await tx.officeTerm.create({ data: { office: 'MP', playerId: c.playerId, partyId: p.id, seatNo, electionId: e.id } })
        await this.core.notifyPlayer(tx, c.playerId, { kind: 'election.won', title: 'Milletvekili seçildiniz', body: `${seatNo}. sandalye. Kanun teklif edebilir ve oylamalara katılabilirsiniz.`, data: { electionId: e.id } })
        names.push(c.player.username)
      }
    }
    const abbr = await tx.politicalParty.findMany({ where: { id: { in: partyIds } }, select: { id: true, abbreviation: true } })
    const summary = parties.filter((p) => (won.get(p.id) ?? 0) > 0).map((p) => `${abbr.find((a) => a.id === p.id)!.abbreviation} ${won.get(p.id)}`).join(', ')
    await this.core.record(tx, {
      kind: 'election.result',
      title: `Genel seçim sonuçlandı: ${seatNo}/${seats} sandalye doldu`,
      body: seatNo ? `Sandalye dağılımı: ${summary}. Katılım: ${e.turnout} oy.${seatNo < seats ? ` ${seats - seatNo} sandalye aday yetersizliğinden boş kaldı.` : ''}` : `Hiçbir parti sandalye kazanamadı (katılım: ${e.turnout}). Meclis boş.`,
      importance: 3,
      data: { electionId: e.id },
    })
  }

  private async countSingle(tx: Tx, e: Election) {
    const office = ELECTION_KIND_INFO[e.kind].office
    const tallies = await tx.vote.groupBy({ by: ['candidateId'], where: { electionId: e.id }, _count: true })
    const cands = await tx.electionCandidate.findMany({ where: { electionId: e.id }, orderBy: { createdAt: 'asc' }, include: { player: playerSel } })
    for (const c of cands) await tx.electionCandidate.update({ where: { id: c.id }, data: { votes: tallies.find((t) => t.candidateId === c.id)?._count ?? 0 } })
    // En çok oy; eşitlikte önce başvuran (kural herkese açık)
    let winner: (typeof cands)[number] | null = null
    let best = 0
    for (const c of cands) {
      const v = tallies.find((t) => t.candidateId === c.id)?._count ?? 0
      if (c.status === 'ACTIVE' && v > best) {
        winner = c
        best = v
      }
    }
    await this.pol.endTerms(tx, { office }, 'ELECTION')
    if (!winner) {
      await this.core.record(tx, { kind: 'election.result', title: `${ELECTION_KIND_INFO[e.kind].name} sonuçsuz kaldı`, body: `Geçerli oy alan aday olmadığı için ${OFFICE_INFO[office].name} makamı boş.`, importance: 2, data: { electionId: e.id } })
      return
    }
    // Kazananın başka bir yürütme makamı varsa o görev biter (tek makam kuralı)
    const other = await this.pol.executiveOffice(tx, winner.playerId)
    if (other) await this.pol.endTerms(tx, { playerId: winner.playerId, office: other }, 'RESIGNED')
    await tx.electionCandidate.update({ where: { id: winner.id }, data: { elected: true } })
    await tx.officeTerm.create({ data: { office, playerId: winner.playerId, partyId: winner.partyId, electionId: e.id } })
    await this.core.notifyPlayer(tx, winner.playerId, { kind: 'election.won', title: `${OFFICE_INFO[office].name} seçildiniz`, body: `${best} oy aldınız.${other ? ` ${OFFICE_INFO[other].name} göreviniz sona erdi.` : ''}`, data: { electionId: e.id } })
    await this.core.record(tx, {
      kind: 'election.result',
      title: `${winner.player.username} ${OFFICE_INFO[office].name} seçildi`,
      body: `${best} oy (katılım ${e.turnout}).`,
      actorProfileId: winner.playerId,
      importance: 3,
      data: { electionId: e.id },
    })
  }
}
