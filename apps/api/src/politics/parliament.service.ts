import { Injectable } from '@nestjs/common'
import {
  BUDGET_HOLDERS,
  LAW_KIND_INFO,
  LAW_STATUS_INFO,
  LAW_VOTING_HOURS,
  MAX_OPEN_LAWS_PER_MP,
  OFFICE_INFO,
  PARLIAMENT_SEATS,
  formatAkce,
  formatRate,
  lawOutcome,
  type BudgetHolder,
  type LawBriefDto,
  type LawDto,
  type LawInput,
  type LawVoteChoice,
  type Office,
  type ParliamentDto,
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
import type { Law } from '../generated/prisma/client.js'
import { PoliticsCoreService, playerSel } from './politics-core.service.js'

const conflict = Errors.conflict
type LawRow = Law & { proposer: { id: string; username: string; avatar: number } }

/**
 * PARLAMENTO — milletvekilleri kanun teklif eder ve açık oyla karar verir. Kabul için dolu sandalyelerin salt
 * çoğunluğu gerekir; sonuç belli olunca oylama erken biter, aksi halde süre sonunda karara bağlanır.
 * Kanun türleri: genel (metin), vergi oranları, devlet bütçesi (Hükümet Başkanı sunar), güven oylaması, gensoru,
 * meclis başkanı seçimi. Kabul edilen kanunun etkisi aynı işlemde uygulanır.
 */
@Injectable()
export class ParliamentService {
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

  private brief(l: LawRow): LawBriefDto {
    return {
      id: l.id,
      number: l.number,
      kind: l.kind,
      title: l.title,
      status: l.status,
      proposer: l.proposer,
      yes: l.yes,
      no: l.no,
      abstain: l.abstain,
      votingEndsAt: l.votingEndsAt.toISOString(),
      decidedAt: l.decidedAt?.toISOString() ?? null,
      createdAt: l.createdAt.toISOString(),
    }
  }

  private async effect(l: Law): Promise<string> {
    const p = l.payload as Record<string, unknown>
    switch (l.kind) {
      case 'TAX':
        return `Transfer vergisi ${formatRate(Number(p.transferTaxBps))}, gelir vergisi ${formatRate(Number(p.incomeTaxBps))}`
      case 'BUDGET': {
        const a = p.allocations as Record<BudgetHolder, number>
        const parts = BUDGET_HOLDERS.filter((h) => a[h] > 0).map((h) => `${OFFICE_INFO[h].name.replace(' Bakanı', ' Bakanlığı').replace('Şehir Valisi', 'Valilik')}: ${formatAkce(a[h])}`)
        return `Hazineden ${formatAkce(BUDGET_HOLDERS.reduce((s, h) => s + (a[h] ?? 0), 0))} ödenek — ${parts.join(', ')}`
      }
      case 'CONFIDENCE':
      case 'SPEAKER': {
        const pl = await this.prisma.playerProfile.findUnique({ where: { id: String(p.playerId) }, select: { username: true } })
        return `${pl?.username ?? '—'} ${l.kind === 'CONFIDENCE' ? 'Hükümet Başkanı' : 'Meclis Başkanı'} olur`
      }
      case 'CENSURE':
        return `${OFFICE_INFO[p.office as Office].name} görevden düşer${p.office === 'PRIME_MINISTER' ? ' (bütün bakanlar da düşer)' : ''}`
      default:
        return 'Metin kanunu: yürürlüğe girer ve dünya tarihine yazılır'
    }
  }

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  async overview(userId: string): Promise<ParliamentDto> {
    const me = await this.players.requireProfile(userId)
    const [terms, speaker, laws, inForce, isMp, open, pm] = await Promise.all([
      this.prisma.officeTerm.findMany({ where: { office: 'MP', endedAt: null }, include: { player: playerSel, party: { select: { id: true, abbreviation: true, color: true } } }, orderBy: { seatNo: 'asc' } }),
      this.pol.officeHolders(this.prisma, ['SPEAKER']),
      this.prisma.law.findMany({ where: { OR: [{ status: 'VOTING' }, { decidedAt: { gt: new Date(Date.now() - 14 * 86_400_000) } }] }, include: { proposer: playerSel }, orderBy: { number: 'desc' }, take: 50 }),
      this.prisma.law.findMany({ where: { kind: 'GENERAL', status: 'PASSED' }, include: { proposer: playerSel }, orderBy: { number: 'desc' }, take: 50 }),
      this.pol.isMp(this.prisma, me.id),
      this.prisma.law.count({ where: { proposerId: me.id, status: 'VOTING' } }),
      this.pol.holder(this.prisma, 'PRIME_MINISTER'),
    ])
    const seats = Array.from({ length: PARLIAMENT_SEATS }, (_, i) => {
      const t = terms.find((x) => x.seatNo === i + 1)
      return { office: 'MP' as const, name: `${i + 1}. sandalye`, holder: t?.player ?? null, party: t?.party ?? null, since: t?.startedAt.toISOString() ?? null, seatNo: i + 1 }
    })
    const byParty = new Map<string, { id: string; abbreviation: string; color: string; seats: number }>()
    for (const t of terms) if (t.party) byParty.set(t.party.id, { ...t.party, seats: (byParty.get(t.party.id)?.seats ?? 0) + 1 })
    return {
      seats,
      filled: terms.length,
      total: PARLIAMENT_SEATS,
      speaker: speaker[0]!,
      parties: [...byParty.values()].sort((a, b) => b.seats - a.seats),
      laws: laws.map((l) => this.brief(l)),
      inForce: inForce.map((l) => this.brief(l)),
      viewer: { isMp, openProposals: open, isPrimeMinister: pm?.playerId === me.id },
    }
  }

  async detail(userId: string, id: string): Promise<LawDto> {
    const me = await this.players.requireProfile(userId)
    const l = await this.prisma.law.findUnique({ where: { id }, include: { proposer: playerSel, votes: { include: { player: playerSel }, orderBy: { castAt: 'asc' } } } })
    if (!l) throw Errors.notFound('Kanun teklifi bulunamadı.')
    const [isMp, seats, speaker] = await Promise.all([this.pol.isMp(this.prisma, me.id), this.pol.filledSeats(this.prisma), this.pol.holder(this.prisma, 'SPEAKER')])
    const voterParties = await this.prisma.partyMember.findMany({ where: { playerId: { in: l.votes.map((v) => v.playerId) }, status: 'ACTIVE' }, include: { party: { select: { abbreviation: true } } } })
    const myVote = l.votes.find((v) => v.playerId === me.id)?.choice ?? null
    const noVotes = l.yes + l.no + l.abstain === 0
    return {
      ...this.brief(l),
      body: l.body,
      statusNote: l.statusNote,
      payload: l.payload as Record<string, unknown>,
      effect: await this.effect(l),
      seats,
      votes: l.votes.map((v) => ({ player: v.player, choice: v.choice, party: voterParties.find((p) => p.playerId === v.playerId)?.party.abbreviation ?? null })),
      viewer: {
        isMp,
        myVote,
        canWithdraw: l.status === 'VOTING' && l.proposerId === me.id && noVotes,
        canRemove: l.status === 'VOTING' && l.kind === 'GENERAL' && noVotes && speaker?.playerId === me.id,
      },
    }
  }

  // ---------------------------------------------------------------------------
  // Teklif
  // ---------------------------------------------------------------------------

  async propose(userId: string, input: LawInput & { body: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.title, input.body)
    const season = await this.seasons.current()
    const id = await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      if (!(await this.pol.isMp(tx, me.id))) throw Errors.forbidden('Kanun teklifini yalnızca milletvekilleri verebilir.')
      if ((await tx.law.count({ where: { proposerId: me.id, status: 'VOTING' } })) >= MAX_OPEN_LAWS_PER_MP) {
        throw conflict('TOO_MANY_OPEN', `Aynı anda en fazla ${MAX_OPEN_LAWS_PER_MP} açık teklifiniz olabilir.`)
      }
      let payload: Record<string, unknown> = {}
      switch (input.kind) {
        case 'TAX': {
          const cur = await this.tax.policy(tx)
          if (cur.transferTaxBps === input.transferTaxBps && cur.incomeTaxBps === input.incomeTaxBps) throw Errors.badRequest('NO_CHANGE', 'Önerilen oranlar yürürlüktekilerle aynı.')
          payload = { transferTaxBps: input.transferTaxBps, incomeTaxBps: input.incomeTaxBps, previous: { transferTaxBps: cur.transferTaxBps, incomeTaxBps: cur.incomeTaxBps } }
          break
        }
        case 'BUDGET': {
          const pm = await this.pol.holder(tx, 'PRIME_MINISTER')
          if (pm?.playerId !== me.id) throw Errors.forbidden('Devlet bütçesini yalnızca Hükümet Başkanı sunabilir.')
          const total = BUDGET_HOLDERS.reduce((s, h) => s + ((input.allocations as Record<BudgetHolder, number>)[h] ?? 0), 0)
          const treasury = await tx.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' } })
          if (BigInt(total) > treasury.balance) throw Errors.unprocessable('TREASURY_INSUFFICIENT', `Hazinede ${formatAkce(treasury.balance)} var; ${formatAkce(total)} ödenek yazılamaz.`)
          payload = { allocations: input.allocations }
          break
        }
        case 'CONFIDENCE':
        case 'SPEAKER': {
          const office: Office = input.kind === 'CONFIDENCE' ? 'PRIME_MINISTER' : 'SPEAKER'
          if (await this.pol.holder(tx, office)) throw conflict('OFFICE_FILLED', `${OFFICE_INFO[office].name} makamı dolu; önce gensoru gerekir.`)
          if (!(await this.pol.isMp(tx, input.playerId))) throw Errors.badRequest('NOT_MP', 'Aday bir milletvekili olmalı.')
          const other = await this.pol.executiveOffice(tx, input.playerId)
          if (other) throw conflict('HAS_OFFICE', `Aday zaten ${OFFICE_INFO[other].name}; bir oyuncu tek yürütme makamı tutabilir.`)
          payload = { playerId: input.playerId }
          break
        }
        case 'CENSURE': {
          if (!(await this.pol.holder(tx, input.office))) throw conflict('OFFICE_VACANT', `${OFFICE_INFO[input.office].name} makamı zaten boş.`)
          const open = await tx.law.findMany({ where: { kind: 'CENSURE', status: 'VOTING' }, select: { payload: true } })
          if (open.some((o) => (o.payload as { office?: string }).office === input.office)) throw conflict('OPEN_LAW_EXISTS', 'Bu makam için açık bir gensoru var.')
          payload = { office: input.office }
          break
        }
        default:
          break
      }
      try {
        const l = await tx.law.create({
          data: { seasonId: season.id, kind: input.kind, title: input.title, body: input.body ?? '', payload: payload as object, proposerId: me.id, votingEndsAt: new Date(Date.now() + LAW_VOTING_HOURS * 3_600_000) },
        })
        const mps = await tx.officeTerm.findMany({ where: { office: 'MP', endedAt: null, playerId: { not: me.id } }, select: { playerId: true } })
        for (const m of mps) await this.core.notifyPlayer(tx, m.playerId, { kind: 'law.proposed', title: `${LAW_KIND_INFO[l.kind].name}: ${l.title}`, body: `${me.username} teklif etti. Oylama ${LAW_VOTING_HOURS} saat sürer.`, data: { lawId: l.id } })
        if (l.kind !== 'GENERAL') await this.core.record(tx, { kind: 'law.proposed', title: `Mecliste ${LAW_KIND_INFO[l.kind].name.toLocaleLowerCase('tr-TR')}: ${l.title}`, body: `${me.username} teklif etti.`, actorProfileId: me.id, data: { lawId: l.id } })
        await this.audit.write({ actorUserId: userId, action: 'law.propose', targetType: 'law', targetId: l.id, client, meta: { kind: l.kind } }, tx)
        return l.id
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('OPEN_LAW_EXISTS', `Oylamada bekleyen bir ${LAW_KIND_INFO[input.kind].name.toLocaleLowerCase('tr-TR')} var.`)
        throw e
      }
    })
    return this.detail(userId, id)
  }

  async vote(userId: string, id: string, choice: LawVoteChoice, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      const l = await tx.law.findUnique({ where: { id } })
      if (!l) throw Errors.notFound('Kanun teklifi bulunamadı.')
      if (l.status !== 'VOTING' || l.votingEndsAt <= new Date()) throw conflict('NOT_VOTING', 'Bu teklifin oylaması bitti.')
      if (!(await this.pol.isMp(tx, me.id))) throw Errors.forbidden('Meclis oylamalarına yalnızca milletvekilleri katılır.')
      try {
        await tx.lawVote.create({ data: { lawId: id, playerId: me.id, choice } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_VOTED', 'Bu teklifte oyunuzu kullandınız; meclis oyu değiştirilemez.')
        throw e
      }
      const field = choice === 'YES' ? 'yes' : choice === 'NO' ? 'no' : 'abstain'
      const updated = await tx.law.update({ where: { id }, data: { [field]: { increment: 1 } } })
      await this.audit.write({ actorUserId: userId, action: 'law.vote', targetType: 'law', targetId: id, client, meta: { choice } }, tx)
      await this.finalize(tx, updated, false)
    })
    return this.detail(userId, id)
  }

  async withdraw(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      const l = await tx.law.findUnique({ where: { id } })
      if (!l || l.proposerId !== me.id) throw Errors.notFound('Kanun teklifi bulunamadı.')
      if (l.status !== 'VOTING' || l.yes + l.no + l.abstain > 0) throw conflict('CANNOT_WITHDRAW', 'Oy kullanılmaya başlanan teklif geri çekilemez.')
      await tx.law.update({ where: { id }, data: { status: 'WITHDRAWN', decidedAt: new Date(), statusNote: 'Teklif sahibi geri çekti.' } })
    })
    return this.detail(userId, id)
  }

  /** Meclis Başkanı oy verilmemiş genel kanun tekliflerini gerekçesiyle gündemden çıkarır. */
  async remove(userId: string, id: string, reason: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(reason)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      await this.pol.requireOffice(tx, me.id, 'SPEAKER')
      const l = await tx.law.findUnique({ where: { id } })
      if (!l) throw Errors.notFound('Kanun teklifi bulunamadı.')
      if (l.status !== 'VOTING' || l.kind !== 'GENERAL' || l.yes + l.no + l.abstain > 0) throw conflict('CANNOT_REMOVE', 'Yalnızca oy verilmemiş genel kanun teklifleri gündemden çıkarılabilir.')
      await tx.law.update({ where: { id }, data: { status: 'VOID', decidedAt: new Date(), statusNote: `Meclis Başkanı gündemden çıkardı: ${reason}` } })
      await this.core.notifyPlayer(tx, l.proposerId, { kind: 'law.removed', title: `“${l.title}” gündemden çıkarıldı`, body: reason, data: { lawId: id } })
      await this.audit.write({ actorUserId: userId, action: 'law.remove', targetType: 'law', targetId: id, client, meta: { reason } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Karar ve etkiler
  // ---------------------------------------------------------------------------

  async resolveDue(now = new Date()) {
    const due = await this.prisma.law.findMany({ where: { status: 'VOTING', votingEndsAt: { lte: now } }, select: { id: true } })
    for (const d of due) {
      await this.prisma.$transaction(async (tx) => {
        await this.pol.lockPolitics(tx)
        const l = await tx.law.findUnique({ where: { id: d.id } })
        if (l?.status === 'VOTING') await this.finalize(tx, l, true)
      })
    }
    return due.length
  }

  private async finalize(tx: Tx, l: Law, expired: boolean) {
    const seats = await this.pol.filledSeats(tx)
    const outcome = lawOutcome({ yes: l.yes, no: l.no, abstain: l.abstain, seats, expired })
    if (!outcome) return
    const proposer = await tx.playerProfile.findUniqueOrThrow({ where: { id: l.proposerId }, select: { username: true } })
    let status: 'PASSED' | 'REJECTED' | 'VOID' = outcome
    let note = outcome === 'PASSED' ? `Kabul ${l.yes} / ${seats} sandalye.` : `Kabul ${l.yes}, ret ${l.no}, çekimser ${l.abstain} (${seats} sandalye; salt çoğunluk sağlanamadı).`
    if (outcome === 'PASSED') {
      const voidReason = await this.apply(tx, l)
      if (voidReason) {
        status = 'VOID'
        note = `Kabul edildi ancak uygulanamadı: ${voidReason}`
      }
    }
    await tx.law.update({ where: { id: l.id }, data: { status, statusNote: note, decidedAt: new Date() } })
    await this.core.notifyPlayer(tx, l.proposerId, { kind: 'law.decided', title: `“${l.title}”: ${LAW_STATUS_INFO[status]}`, body: note, data: { lawId: l.id } })
    if (status === 'PASSED' || l.kind !== 'GENERAL') {
      await this.core.record(tx, {
        kind: `law.${status.toLowerCase()}`,
        title: `${LAW_KIND_INFO[l.kind].name} ${status === 'PASSED' ? 'kabul edildi' : status === 'VOID' ? 'uygulanamadı' : 'reddedildi'}: ${l.title}`,
        body: `${note} Teklif: ${proposer.username}. ${status === 'PASSED' ? await this.effect(l) : ''}`.trim(),
        importance: status === 'PASSED' && (l.kind === 'CONFIDENCE' || l.kind === 'CENSURE') ? 3 : 2,
        data: { lawId: l.id },
      })
    }
  }

  /** Kabul edilen kanunun etkisini uygular; uygulanamıyorsa nedenini döndürür. */
  private async apply(tx: Tx, l: Law): Promise<string | null> {
    const p = l.payload as Record<string, unknown>
    switch (l.kind) {
      case 'TAX':
        await tx.taxPolicy.update({ where: { id: 1 }, data: { transferTaxBps: Number(p.transferTaxBps), incomeTaxBps: Number(p.incomeTaxBps), updatedAt: new Date() } })
        return null
      case 'BUDGET': {
        const a = p.allocations as Record<BudgetHolder, number>
        const total = BigInt(BUDGET_HOLDERS.reduce((s, h) => s + (a[h] ?? 0), 0))
        const treasuryId = await this.tax.treasuryAccountId(tx)
        if ((await this.core.lockedBalance(tx, treasuryId)) < total) return 'hazinede yeterli para yok'
        const accounts = await this.pol.budgetAccounts(tx)
        const lines = [{ accountId: treasuryId, amount: -total }, ...BUDGET_HOLDERS.filter((h) => a[h] > 0).map((h) => ({ accountId: accounts.get(h)!.id, amount: BigInt(a[h]) }))]
        await this.ledger.post(tx, { type: 'BUDGET_ALLOCATION', idempotencyKey: `budget-law:${l.id}`, description: `Devlet bütçesi (Kanun ${l.number}): ${l.title}`, lines })
        return null
      }
      case 'CONFIDENCE':
      case 'SPEAKER': {
        const office: Office = l.kind === 'CONFIDENCE' ? 'PRIME_MINISTER' : 'SPEAKER'
        const playerId = String(p.playerId)
        if (await this.pol.holder(tx, office)) return `${OFFICE_INFO[office].name} makamı bu sırada doldu`
        if (!(await this.pol.isMp(tx, playerId))) return 'aday artık milletvekili değil'
        if (await this.pol.executiveOffice(tx, playerId)) return 'aday başka bir yürütme makamına geçti'
        const party = await tx.partyMember.findUnique({ where: { playerId }, select: { partyId: true, status: true } })
        await tx.officeTerm.create({ data: { office, playerId, lawId: l.id, partyId: party?.status === 'ACTIVE' ? party.partyId : null } })
        await this.core.notifyPlayer(tx, playerId, { kind: 'office.start', title: `${OFFICE_INFO[office].name} oldunuz`, body: OFFICE_INFO[office].powers.join(' · '), data: { lawId: l.id } })
        return null
      }
      case 'CENSURE': {
        const ended = await this.pol.endTerms(tx, { office: p.office as Office }, 'CENSURE')
        if (!ended.length) return 'makam zaten boşalmıştı'
        for (const t of ended) await this.core.notifyPlayer(tx, t.playerId, { kind: 'office.end', title: `${OFFICE_INFO[t.office].name} göreviniz sona erdi`, body: t.office === p.office ? 'Meclis gensoruyu kabul etti.' : 'Hükümet gensoruyla düştü.', data: { lawId: l.id } })
        return null
      }
      default:
        return null
    }
  }
}
