import { Injectable } from '@nestjs/common'
import {
  BUDGET_HOLDERS,
  LATER_OFFICES,
  MINISTRIES,
  MINISTRY_TARGETS,
  OFFICES,
  OFFICE_INFO,
  formatAkce,
  formatRate,
  type BudgetHolder,
  type GovernmentDto,
  type GrantDto,
  type GrantInput,
  type MinistryOffice,
  type Office,
  type PoliticsHomeDto,
  type TenderDto,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { CompanyCoreService } from '../companies/company-core.service.js'
import { assertNoPersonalData } from '../media/media.service.js'
import { PoliticsCoreService, playerSel } from './politics-core.service.js'
import { ElectionsService } from './elections.service.js'
import { PartiesService } from './parties.service.js'

type Db = Tx | PrismaService
const conflict = Errors.conflict

/**
 * HÜKÜMET VE DEVLET — Hükümet Başkanı bakanları atar; bakanlar ve vali meclisin onayladığı bütçeden kamu ödemesi
 * yapar (kendilerine ya da yönettikleri kuruluşlara ödeme yapamaz); Bayındırlık Bakanı ihale açar ve ihale en düşük
 * teklife otomatik verilir; Merkez Bankası Başkanı azami kredi faizini belirler; makam sahipleri rapor yayımlar.
 * Hiçbir makam para basamaz: bütçeler yalnızca hazineden, kabul edilmiş bütçe kanunuyla dolar.
 */
@Injectable()
export class GovernmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CompanyCoreService,
    private readonly pol: PoliticsCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly players: PlayersService,
    private readonly elections: ElectionsService,
    private readonly parties: PartiesService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Okuma
  // ---------------------------------------------------------------------------

  /** Açık ihalelerin azami bedelleri Bayındırlık bütçesinde ayrılmış sayılır. */
  private async reserved(db: Db) {
    const r = await db.tender.aggregate({ where: { status: 'OPEN' }, _sum: { maxPrice: true } })
    return r._sum.maxPrice ?? 0n
  }

  async home(userId: string): Promise<PoliticsHomeDto> {
    const me = await this.players.requireProfile(userId)
    const [elections, parties, membership, myOffices, filled, openLaws, holders] = await Promise.all([
      this.elections.list(),
      this.parties.list(),
      this.pol.partyOf(this.prisma, me.id),
      this.pol.officesOf(this.prisma, me.id),
      this.pol.filledSeats(this.prisma),
      this.prisma.law.count({ where: { status: 'VOTING' } }),
      this.pol.officeHolders(this.prisma, OFFICES.filter((o) => o !== 'MP')),
    ])
    const h = (o: Office) => holders.find((x) => x.office === o)?.holder ?? null
    return {
      elections,
      parties,
      myParty: membership ? { id: membership.partyId, name: membership.party.name, abbreviation: membership.party.abbreviation, role: membership.role, pending: membership.status === 'PENDING' } : null,
      myOffices,
      parliament: { filled, total: 15, openLaws },
      government: {
        primeMinister: h('PRIME_MINISTER'),
        ministers: holders.filter((x) => (MINISTRIES as readonly string[]).includes(x.office) && x.holder).length,
        speaker: h('SPEAKER'),
        governor: h('GOVERNOR'),
        centralBank: h('CENTRAL_BANK_GOVERNOR'),
      },
    }
  }

  async overview(userId: string): Promise<GovernmentDto> {
    const me = await this.players.requireProfile(userId)
    const [offices, accounts, treasury, policy, grants, tenders, reports, myOffices, managed, reserved] = await Promise.all([
      this.pol.officeHolders(this.prisma, OFFICES.filter((o) => o !== 'MP')),
      this.pol.budgetAccounts(this.prisma),
      this.prisma.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' } }),
      this.prisma.taxPolicy.findUniqueOrThrow({ where: { id: 1 } }),
      this.grants(),
      this.tenders(me.id),
      this.prisma.officeReport.findMany({ include: { author: playerSel }, orderBy: { createdAt: 'desc' }, take: 30 }),
      this.pol.officesOf(this.prisma, me.id),
      this.prisma.companyOfficer.findMany({ where: { playerId: me.id, company: { status: 'ACTIVE' } }, select: { company: { select: { id: true, name: true } } } }),
      this.reserved(this.prisma),
    ])
    return {
      offices,
      later: LATER_OFFICES,
      budgets: BUDGET_HOLDERS.map((h) => ({
        holder: h,
        name: accounts.get(h)!.name,
        officeHolder: offices.find((o) => o.office === h)?.holder ?? null,
        balance: accounts.get(h)!.balance.toString(),
        reserved: h === 'MINISTER_PUBLIC_WORKS' ? reserved.toString() : '0',
        targets: MINISTRY_TARGETS[h],
      })),
      treasury: treasury.balance.toString(),
      tax: { transferTaxBps: policy.transferTaxBps, incomeTaxBps: policy.incomeTaxBps, maxLoanRateBps: policy.maxLoanRateBps },
      grants,
      tenders,
      reports: reports.map((r) => ({ id: r.id, office: r.office, officeName: OFFICE_INFO[r.office].name, author: r.author, title: r.title, body: r.body, createdAt: r.createdAt.toISOString() })),
      viewer: { offices: myOffices, managedCompanies: managed.map((m) => m.company) },
    }
  }

  private async grants(): Promise<GrantDto[]> {
    const rows = await this.prisma.stateGrant.findMany({ include: { by: playerSel, targetPlayer: playerSel }, orderBy: { createdAt: 'desc' }, take: 50 })
    const [companies, outlets, clubs] = await Promise.all([
      this.prisma.company.findMany({ where: { id: { in: rows.flatMap((r) => (r.targetCompanyId ? [r.targetCompanyId] : [])) } }, select: { id: true, name: true } }),
      this.prisma.mediaOutlet.findMany({ where: { id: { in: rows.flatMap((r) => (r.targetOutletId ? [r.targetOutletId] : [])) } }, select: { id: true, name: true } }),
      this.prisma.sportsClub.findMany({ where: { id: { in: rows.flatMap((r) => (r.targetClubId ? [r.targetClubId] : [])) } }, select: { id: true, name: true } }),
    ])
    return rows.map((r) => {
      const id = r.targetPlayerId ?? r.targetCompanyId ?? r.targetOutletId ?? r.targetClubId!
      const name =
        r.targetPlayer?.username ?? [...companies, ...outlets, ...clubs].find((x) => x.id === id)?.name ?? '—'
      return { id: r.id, holder: r.holder as BudgetHolder, by: r.by, target: { type: r.targetType, id, name }, amount: r.amount.toString(), purpose: r.purpose, createdAt: r.createdAt.toISOString() }
    })
  }

  private async tenders(viewerId: string): Promise<TenderDto[]> {
    const rows = await this.prisma.tender.findMany({ include: { createdBy: playerSel, bids: true }, orderBy: { createdAt: 'desc' }, take: 30 })
    const managed = await this.prisma.companyOfficer.findMany({ where: { playerId: viewerId }, select: { companyId: true, company: { select: { name: true } } } })
    const winners = await this.prisma.company.findMany({ where: { id: { in: rows.flatMap((r) => (r.winnerCompanyId ? [r.winnerCompanyId] : [])) } }, select: { id: true, name: true } })
    return rows.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      maxPrice: t.maxPrice.toString(),
      closesAt: t.closesAt.toISOString(),
      status: t.status,
      createdBy: t.createdBy,
      bids: t.bids.length,
      winner: t.winnerCompanyId ? { company: winners.find((w) => w.id === t.winnerCompanyId) ?? { id: t.winnerCompanyId, name: '—' }, price: t.winningPrice!.toString() } : null,
      myBids: t.bids.flatMap((b) => {
        const m = managed.find((x) => x.companyId === b.companyId)
        return m ? [{ companyId: b.companyId, companyName: m.company.name, price: b.price.toString() }] : []
      }),
    }))
  }

  // ---------------------------------------------------------------------------
  // Atama, görevden alma, istifa
  // ---------------------------------------------------------------------------

  async appoint(userId: string, input: { office: MinistryOffice; username: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const target = await this.core.playerByName(this.prisma, input.username)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      await this.pol.requireOffice(tx, me.id, 'PRIME_MINISTER')
      const other = await this.pol.executiveOffice(tx, target.id)
      if (other) throw conflict('HAS_OFFICE', `${target.username} zaten ${OFFICE_INFO[other].name}; bir oyuncu tek yürütme makamı tutabilir.`)
      const prev = await this.pol.endTerms(tx, { office: input.office }, 'DISMISSED')
      for (const t of prev) await this.core.notifyPlayer(tx, t.playerId, { kind: 'office.end', title: `${OFFICE_INFO[t.office].name} göreviniz sona erdi`, body: `${me.username} yerinize ${target.username} adını atadı.` })
      const party = await tx.partyMember.findUnique({ where: { playerId: target.id }, select: { partyId: true, status: true } })
      await tx.officeTerm.create({ data: { office: input.office, playerId: target.id, appointedById: me.id, partyId: party?.status === 'ACTIVE' ? party.partyId : null } })
      await this.core.notifyPlayer(tx, target.id, { kind: 'office.start', title: `${OFFICE_INFO[input.office].name} olarak atandınız`, body: `${me.username} sizi atadı. Görevi istemezseniz istifa edebilirsiniz.` })
      await this.core.record(tx, { kind: 'government.appoint', title: `${target.username} ${OFFICE_INFO[input.office].name} oldu`, body: `Hükümet Başkanı ${me.username} atadı.`, actorProfileId: target.id, importance: 2 })
      await this.audit.write({ actorUserId: userId, action: 'government.appoint', targetType: 'office', targetId: input.office, client, meta: { playerId: target.id } }, tx)
    })
    return this.overview(userId)
  }

  async dismiss(userId: string, office: MinistryOffice, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      await this.pol.requireOffice(tx, me.id, 'PRIME_MINISTER')
      const ended = await this.pol.endTerms(tx, { office }, 'DISMISSED')
      if (!ended.length) throw conflict('OFFICE_VACANT', 'Bu bakanlık zaten boş.')
      for (const t of ended) await this.core.notifyPlayer(tx, t.playerId, { kind: 'office.end', title: `${OFFICE_INFO[t.office].name} göreviniz sona erdi`, body: `${me.username} sizi görevden aldı.` })
      await this.audit.write({ actorUserId: userId, action: 'government.dismiss', targetType: 'office', targetId: office, client }, tx)
    })
    return this.overview(userId)
  }

  async resign(userId: string, office: Office, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      const ended = await this.pol.endTerms(tx, { office, playerId: me.id }, 'RESIGNED')
      if (!ended.length) throw Errors.notFound('Bu makamda göreviniz yok.')
      // Hükümet Başkanı istifa ederse bakanlar da düşer
      for (const t of ended.filter((x) => x.playerId !== me.id)) await this.core.notifyPlayer(tx, t.playerId, { kind: 'office.end', title: `${OFFICE_INFO[t.office].name} göreviniz sona erdi`, body: 'Hükümet Başkanı istifa etti; hükümet düştü.' })
      await this.core.record(tx, { kind: 'office.resign', title: `${me.username} ${OFFICE_INFO[office].name} görevinden istifa etti`, body: office === 'MP' ? 'Sandalye bir sonraki seçime kadar boş kalacak.' : `${OFFICE_INFO[office].name} makamı boşaldı.`, actorProfileId: me.id, importance: office === 'MP' ? 1 : 2 })
      await this.audit.write({ actorUserId: userId, action: 'office.resign', targetType: 'office', targetId: office, client }, tx)
    })
    return this.overview(userId)
  }

  // ---------------------------------------------------------------------------
  // Kamu ödemeleri
  // ---------------------------------------------------------------------------

  async grant(userId: string, holder: BudgetHolder, input: Required<GrantInput>, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    if (!MINISTRY_TARGETS[holder].includes(input.targetType)) throw Errors.badRequest('INVALID_TARGET', `${OFFICE_INFO[holder].name} bu tür alıcıya ödeme yapamaz.`)
    assertNoPersonalData(input.purpose)
    const key = `grant:${holder}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      await this.pol.requireOffice(tx, me.id, holder)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const t = await this.resolveTarget(tx, input.targetType, input.target, me.id)
      if (t.playerIds.length) await this.core.lockPlayers(tx, ...t.playerIds)
      const budget = await this.pol.budgetAccount(tx, holder)
      const available = (await this.core.lockedBalance(tx, budget.id)) - (holder === 'MINISTER_PUBLIC_WORKS' ? await this.reserved(tx) : 0n)
      const amount = BigInt(input.amount)
      if (available < amount) throw Errors.unprocessable('BUDGET_INSUFFICIENT', `Bütçede kullanılabilir ${formatAkce(available < 0n ? 0n : available)} var.`)
      const { transaction } = await this.ledger.post(tx, {
        type: 'STATE_GRANT',
        idempotencyKey: key,
        description: `${OFFICE_INFO[holder].name} kamu ödemesi → ${t.name}: ${input.purpose}`,
        initiatedByUserId: userId,
        lines: [
          { accountId: budget.id, amount: -amount },
          { accountId: t.accountId, amount },
        ],
      })
      await tx.stateGrant.create({
        data: {
          holder,
          byId: me.id,
          targetType: input.targetType,
          targetPlayerId: input.targetType === 'PLAYER' ? t.id : null,
          targetCompanyId: input.targetType === 'COMPANY' ? t.id : null,
          targetOutletId: input.targetType === 'OUTLET' ? t.id : null,
          targetClubId: input.targetType === 'CLUB' ? t.id : null,
          amount,
          purpose: input.purpose,
          ledgerTxId: transaction.id,
        },
      })
      for (const pid of t.notify) await this.core.notifyPlayer(tx, pid, { kind: 'state.grant', title: `Kamu ödemesi: ${formatAkce(amount)}`, body: `${OFFICE_INFO[holder].name} → ${t.name}: ${input.purpose}` })
      await this.core.record(tx, { kind: 'state.grant', title: `${OFFICE_INFO[holder].name} ${t.name} için ${formatAkce(amount)} ödedi`, body: input.purpose, actorProfileId: me.id })
      await this.audit.write({ actorUserId: userId, action: 'state.grant', targetType: input.targetType.toLowerCase(), targetId: t.id, client, meta: { holder, amount: input.amount } }, tx)
    })
    return this.overview(userId)
  }

  /** Alıcıyı çözer; ödemeyi yapan makam sahibi kendisine ya da yönettiği kuruluşa ödeme yapamaz. */
  private async resolveTarget(tx: Tx, type: GrantInput['targetType'], ref: string, actorId: string) {
    const selfDealing = () => Errors.forbidden('Çıkar çatışması: kendinize ya da yönettiğiniz bir kuruluşa kamu ödemesi yapamazsınız.')
    if (type === 'PLAYER') {
      const p = await this.core.playerByName(tx, ref)
      if (p.id === actorId) throw selfDealing()
      return { id: p.id, name: p.username, accountId: (await this.core.playerAccount(tx, p.id)).id, playerIds: [p.id], notify: [p.id] }
    }
    if (!/^[0-9a-f-]{36}$/.test(ref)) throw Errors.badRequest('INVALID_TARGET', 'Alıcı seçin.')
    if (type === 'COMPANY') {
      const c = await tx.company.findUnique({ where: { id: ref } })
      if (!c || c.status !== 'ACTIVE') throw Errors.notFound('Şirket bulunamadı.')
      const officers = await tx.companyOfficer.findMany({ where: { companyId: c.id }, select: { playerId: true } })
      if (officers.some((o) => o.playerId === actorId) || (await tx.shareHolding.count({ where: { companyId: c.id, holderId: actorId } }))) throw selfDealing()
      return { id: c.id, name: c.name, accountId: (await this.core.companyAccount(tx, c.id)).id, playerIds: [], notify: officers.map((o) => o.playerId) }
    }
    if (type === 'OUTLET') {
      const o = await tx.mediaOutlet.findUnique({ where: { id: ref } })
      if (!o || o.status !== 'ACTIVE') throw Errors.notFound('Yayın kuruluşu bulunamadı.')
      if (o.ownerId === actorId || (await tx.mediaStaff.count({ where: { outletId: o.id, playerId: actorId, status: 'ACTIVE' } }))) throw selfDealing()
      const a = await tx.account.findUniqueOrThrow({ where: { mediaOutletId_kind: { mediaOutletId: o.id, kind: 'MAIN' } } })
      return { id: o.id, name: o.name, accountId: a.id, playerIds: [], notify: [o.ownerId] }
    }
    const c = await tx.sportsClub.findUnique({ where: { id: ref } })
    if (!c || c.status !== 'ACTIVE') throw Errors.notFound('Kulüp bulunamadı.')
    const board = await tx.sportsMember.findMany({ where: { clubId: c.id, status: 'ACTIVE', role: { in: ['PRESIDENT', 'BOARD'] } }, select: { playerId: true } })
    if (board.some((b) => b.playerId === actorId)) throw selfDealing()
    const a = await tx.account.findUniqueOrThrow({ where: { sportsClubId_kind: { sportsClubId: c.id, kind: 'MAIN' } } })
    return { id: c.id, name: c.name, accountId: a.id, playerIds: [], notify: board.map((b) => b.playerId) }
  }

  // ---------------------------------------------------------------------------
  // İhaleler
  // ---------------------------------------------------------------------------

  async createTender(userId: string, input: { title: string; description: string; maxPrice: number; hours: number }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.title, input.description)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      await this.pol.requireOffice(tx, me.id, 'MINISTER_PUBLIC_WORKS')
      const budget = await this.pol.budgetAccount(tx, 'MINISTER_PUBLIC_WORKS')
      const available = (await this.core.lockedBalance(tx, budget.id)) - (await this.reserved(tx))
      if (available < BigInt(input.maxPrice)) throw Errors.unprocessable('BUDGET_INSUFFICIENT', `Bütçede ihale için kullanılabilir ${formatAkce(available < 0n ? 0n : available)} var.`)
      const t = await tx.tender.create({ data: { title: input.title, description: input.description, maxPrice: BigInt(input.maxPrice), closesAt: new Date(Date.now() + input.hours * 3_600_000), createdById: me.id } })
      await this.core.record(tx, { kind: 'tender.open', title: `Devlet ihalesi: ${t.title}`, body: `Azami bedel ${formatAkce(t.maxPrice)}. Şirketler ${input.hours} saat içinde teklif verebilir; en düşük teklif kazanır.`, actorProfileId: me.id, importance: 2 })
      await this.audit.write({ actorUserId: userId, action: 'tender.create', targetType: 'tender', targetId: t.id, client, meta: { maxPrice: input.maxPrice } }, tx)
    })
    return this.overview(userId)
  }

  async bid(userId: string, tenderId: string, input: { companyId: string; price: number }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockCompanies(tx, input.companyId)
      const t = await tx.tender.findUnique({ where: { id: tenderId } })
      if (!t) throw Errors.notFound('İhale bulunamadı.')
      if (t.status !== 'OPEN' || t.closesAt <= new Date()) throw conflict('TENDER_CLOSED', 'Bu ihale teklif almıyor.')
      if (BigInt(input.price) > t.maxPrice) throw Errors.unprocessable('OVER_MAX', `Teklif azami bedeli (${formatAkce(t.maxPrice)}) aşamaz.`)
      await this.core.requireManage(tx, input.companyId, me.id)
      const c = await tx.company.findUnique({ where: { id: input.companyId } })
      if (!c || c.status !== 'ACTIVE') throw Errors.notFound('Şirket bulunamadı.')
      // Çıkar çatışması: ihaleyi açan bakanın yönettiği ya da ortağı olduğu şirket teklif veremez
      const minister = await this.pol.holder(tx, 'MINISTER_PUBLIC_WORKS')
      const ministerId = minister?.playerId ?? t.createdById
      if ((await tx.companyOfficer.count({ where: { companyId: c.id, playerId: ministerId } })) || (await tx.shareHolding.count({ where: { companyId: c.id, holderId: ministerId } }))) {
        throw Errors.forbidden('Çıkar çatışması: Bayındırlık Bakanının yönettiği ya da ortağı olduğu şirket ihaleye giremez.')
      }
      await tx.tenderBid.upsert({ where: { tenderId_companyId: { tenderId, companyId: c.id } }, create: { tenderId, companyId: c.id, price: BigInt(input.price), placedById: me.id }, update: { price: BigInt(input.price), placedById: me.id } })
      await this.audit.write({ actorUserId: userId, action: 'tender.bid', targetType: 'tender', targetId: tenderId, client, meta: { companyId: c.id, price: input.price } }, tx)
    })
    return this.overview(userId)
  }

  async closeDueTenders(now = new Date()) {
    const due = await this.prisma.tender.findMany({ where: { status: 'OPEN', closesAt: { lte: now } }, select: { id: true } })
    for (const d of due) {
      await this.prisma.$transaction(async (tx) => {
        await this.pol.lockPolitics(tx)
        const t = await tx.tender.findUnique({ where: { id: d.id }, include: { bids: { orderBy: [{ price: 'asc' }, { updatedAt: 'asc' }] } } })
        if (!t || t.status !== 'OPEN') return
        const active = await tx.company.findMany({ where: { id: { in: t.bids.map((b) => b.companyId) }, status: 'ACTIVE' }, select: { id: true, name: true } })
        const win = t.bids.find((b) => active.some((c) => c.id === b.companyId))
        const budget = await this.pol.budgetAccount(tx, 'MINISTER_PUBLIC_WORKS')
        if (!win || (await this.core.lockedBalance(tx, budget.id)) < win.price) {
          await tx.tender.update({ where: { id: t.id }, data: { status: 'CANCELLED', decidedAt: new Date() } })
          await this.core.record(tx, { kind: 'tender.cancelled', title: `İhale sonuçsuz: ${t.title}`, body: win ? 'Bütçe yetersiz kaldı.' : 'Geçerli teklif gelmedi.' })
          return
        }
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:company:' + win.companyId}))`
        const company = active.find((c) => c.id === win.companyId)!
        await this.ledger.post(tx, {
          type: 'TENDER_PAYMENT',
          idempotencyKey: `tender:${t.id}`,
          description: `Devlet ihalesi: ${t.title} → ${company.name}`,
          lines: [
            { accountId: budget.id, amount: -win.price },
            { accountId: (await this.core.companyAccount(tx, company.id)).id, amount: win.price },
          ],
        })
        await tx.tender.update({ where: { id: t.id }, data: { status: 'AWARDED', winnerCompanyId: company.id, winningPrice: win.price, decidedAt: new Date() } })
        await this.core.notifyOfficers(tx, company.id, { kind: 'tender.won', title: `${company.name} ihaleyi kazandı`, body: `${t.title}: ${formatAkce(win.price)} şirket kasasına geçti.` })
        await this.core.record(tx, { kind: 'tender.awarded', title: `İhaleyi ${company.name} kazandı: ${t.title}`, body: `${t.bids.length} teklif arasında en düşük teklif ${formatAkce(win.price)} (azami ${formatAkce(t.maxPrice)}).`, importance: 2 })
      })
    }
    return due.length
  }

  // ---------------------------------------------------------------------------
  // Rapor ve faiz politikası
  // ---------------------------------------------------------------------------

  async publishReport(userId: string, input: { title: string; body: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.title, input.body)
    await this.prisma.$transaction(async (tx) => {
      const office = await this.pol.executiveOffice(tx, me.id)
      if (!office) throw Errors.forbidden('Rapor yalnızca makam sahipleri (milletvekilliği dışında) yayımlayabilir.')
      const r = await tx.officeReport.create({ data: { office, authorId: me.id, title: input.title, body: input.body } })
      await this.core.record(tx, { kind: 'office.report', title: `${OFFICE_INFO[office].name} raporu: ${r.title}`, body: input.body.slice(0, 200), actorProfileId: me.id })
      await this.audit.write({ actorUserId: userId, action: 'office.report', targetType: 'office_report', targetId: r.id, client }, tx)
    })
    return this.overview(userId)
  }

  async setRateCap(userId: string, maxLoanRateBps: number, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.pol.lockPolitics(tx)
      await this.pol.requireOffice(tx, me.id, 'CENTRAL_BANK_GOVERNOR')
      const cur = await tx.taxPolicy.findUniqueOrThrow({ where: { id: 1 } })
      if (cur.maxLoanRateBps === maxLoanRateBps) throw Errors.badRequest('NO_CHANGE', 'Azami faiz zaten bu düzeyde.')
      await tx.taxPolicy.update({ where: { id: 1 }, data: { maxLoanRateBps, updatedAt: new Date(), updatedByUserId: userId } })
      await this.core.record(tx, { kind: 'central_bank.rate', title: `Merkez Bankası azami kredi faizini ${formatRate(maxLoanRateBps)} yaptı`, body: `Önceki: ${formatRate(cur.maxLoanRateBps)}. Yeni kredi teklifleri bu sınırı aşamaz; mevcut krediler etkilenmez.`, actorProfileId: me.id, importance: 2 })
      await this.audit.write({ actorUserId: userId, action: 'central_bank.rate', targetType: 'tax_policy', targetId: '1', client, meta: { from: cur.maxLoanRateBps, to: maxLoanRateBps } }, tx)
    })
    return this.overview(userId)
  }
}

