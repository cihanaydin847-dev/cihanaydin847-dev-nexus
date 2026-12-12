import { Injectable } from '@nestjs/common'
import {
  COMPANY_FOUNDING_FEE,
  COMPANY_TOTAL_SHARES,
  MAX_COMPANIES_AS_CEO,
  MAX_MANAGERS,
  MAX_PRODUCTS,
  PROPOSAL_KIND_INFO,
  PROPOSAL_TTL_DAYS,
  SECTOR_INFO,
  distributeProRata,
  formatAkce,
  sharePercent,
  taxOf,
  type CompanyDto,
  type CompanyReportDto,
  type FoundCompanyInput,
  type MyCompaniesDto,
  type ProductDto,
  type ProductInput,
  type ProposalDto,
  type ProposalInput,
  type PurchaseInput,
  type PurchaseResultDto,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService, type LedgerLine } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { PayrollService } from '../careers/payroll.service.js'
import { CompanyCoreService, companyNameKey, type Party } from './company-core.service.js'
import type { Company, CompanyProposal } from '../generated/prisma/client.js'
import type { LedgerTxType } from '../generated/prisma/enums.js'

const conflict = Errors.conflict
const DAY_MS = 86_400_000

const TX_LABEL: Partial<Record<LedgerTxType, string>> = {
  COMPANY_FOUNDING: 'Kuruluş sermayesi',
  COMPANY_DEPOSIT: 'Ortak sermaye katkısı',
  COMPANY_SALE: 'Ürün/hizmet satışı',
  TRADE_PAYMENT: 'Sözleşme ödemeleri',
  SALARY: 'Maaşlar',
  DIVIDEND: 'Kâr payı',
  COMPANY_LIQUIDATION: 'Tasfiye',
  TRANSFER: 'Transfer',
}

/** Aynı hesaba düşen satırları birleştirir (defter satırı başına tek hesap). */
function mergeLines(lines: LedgerLine[]): LedgerLine[] {
  const m = new Map<string, bigint>()
  for (const l of lines) m.set(l.accountId, (m.get(l.accountId) ?? 0n) + l.amount)
  return [...m.entries()].filter(([, a]) => a !== 0n).map(([accountId, amount]) => ({ accountId, amount }))
}

/**
 * ŞİRKETLER — kuruluş, yönetim (genel müdür ve yöneticiler), ortaklar kurulu kararları (hisse ağırlıklı oylama),
 * kâr payı, tasfiye, ürün/hizmet satışı, hisse devri, gelir-gider raporu.
 * Şirket kasasından para yalnızca maaş, sözleşme ödemesi, başka şirketten alım, kâr payı ve tasfiyeyle çıkar.
 */
@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CompanyCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly payroll: PayrollService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Kuruluş ve okuma
  // ---------------------------------------------------------------------------

  async found(userId: string, input: Required<FoundCompanyInput>, client: ClientInfo): Promise<CompanyDto> {
    const actor = await this.players.requireProfile(userId)
    const key = `company-found:${actor.id}:${input.idempotencyKey}`
    const companyId = await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id)
      const prior = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, include: { entries: { include: { account: true } } } })
      if (prior) return prior.entries.find((e) => e.account.companyId)!.account.companyId!
      const ceoOf = await tx.companyOfficer.count({ where: { playerId: actor.id, role: 'CEO', company: { status: 'ACTIVE' } } })
      if (ceoOf >= MAX_COMPANIES_AS_CEO) throw conflict('TOO_MANY_COMPANIES', `Aynı anda en fazla ${MAX_COMPANIES_AS_CEO} şirketin genel müdürü olabilirsiniz.`)
      const nameKey = companyNameKey(input.name)
      if (await tx.company.count({ where: { nameKey, status: 'ACTIVE' } })) throw conflict('NAME_TAKEN', 'Bu adla etkin bir şirket zaten var.')
      const main = await this.core.playerAccount(tx, actor.id)
      const cost = BigInt(COMPANY_FOUNDING_FEE + input.capital)
      if ((await this.core.lockedBalance(tx, main.id)) < cost) {
        throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Kuruluş için ${formatAkce(cost)} gerekir (harç ${formatAkce(COMPANY_FOUNDING_FEE)} + sermaye ${formatAkce(input.capital)}).`)
      }
      let c: Company
      try {
        c = await tx.company.create({ data: { name: input.name, nameKey, sector: input.sector, description: input.description, founderId: actor.id, totalShares: COMPANY_TOTAL_SHARES } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('NAME_TAKEN', 'Bu adla etkin bir şirket zaten var.')
        throw e
      }
      const account = await tx.account.create({ data: { ownerType: 'COMPANY', companyId: c.id, name: c.name } })
      await tx.companyOfficer.create({ data: { companyId: c.id, playerId: actor.id, role: 'CEO' } })
      await tx.shareHolding.create({ data: { companyId: c.id, holderId: actor.id, shares: COMPANY_TOTAL_SHARES } })
      await this.ledger.post(tx, {
        type: 'COMPANY_FOUNDING',
        idempotencyKey: key,
        description: `${c.name} kuruluşu: sermaye ${formatAkce(input.capital)}, harç ${formatAkce(COMPANY_FOUNDING_FEE)}`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -cost },
          { accountId: account.id, amount: BigInt(input.capital) },
          { accountId: await this.tax.treasuryAccountId(tx), amount: BigInt(COMPANY_FOUNDING_FEE) },
        ],
      })
      await this.core.record(tx, {
        kind: 'company.founded',
        title: `${c.name} kuruldu`,
        body: `${actor.username}, ${SECTOR_INFO[c.sector].name} sektöründe ${formatAkce(input.capital)} sermayeyle yeni bir şirket kurdu.`,
        actorProfileId: actor.id,
      })
      await this.audit.write({ actorUserId: userId, action: 'company.found', targetType: 'company', targetId: c.id, client, meta: { capital: input.capital, sector: c.sector } }, tx)
      return c.id
    })
    return this.detail(userId, companyId)
  }

  async list(q: { q?: string; sector?: Company['sector']; limit: number; offset: number }) {
    const rows = await this.prisma.company.findMany({
      where: { status: 'ACTIVE', ...(q.sector ? { sector: q.sector } : {}), ...(q.q ? { nameKey: { contains: companyNameKey(q.q) } } : {}) },
      orderBy: [{ reputation: 'desc' }, { createdAt: 'desc' }],
      take: q.limit,
      skip: q.offset,
    })
    return this.core.briefs(rows)
  }

  async mine(userId: string): Promise<MyCompaniesDto> {
    const actor = await this.players.requireProfile(userId)
    const [roles, holdings, orders] = await Promise.all([
      this.prisma.companyOfficer.findMany({ where: { playerId: actor.id, company: { status: 'ACTIVE' } }, include: { company: true }, orderBy: { appointedAt: 'asc' } }),
      this.prisma.shareHolding.findMany({ where: { holderId: actor.id }, include: { company: true }, orderBy: { shares: 'desc' } }),
      this.prisma.shareOrder.groupBy({ by: ['companyId'], where: { sellerId: actor.id, status: 'OPEN' }, _sum: { shares: true } }),
    ])
    const managed = await this.core.briefs(roles.map((r) => r.company))
    const held = await this.core.briefs(holdings.map((h) => h.company))
    return {
      managed: managed.map((b, i) => ({ ...b, role: roles[i]!.role })),
      holdings: held.map((b, i) => {
        const h = holdings[i]!
        return { ...b, shares: h.shares, percent: sharePercent(h.shares, h.company.totalShares), listed: orders.find((o) => o.companyId === h.companyId)?._sum.shares ?? 0 }
      }),
    }
  }

  async detail(userId: string, id: string): Promise<CompanyDto> {
    const actor = await this.players.requireProfile(userId)
    const c = await this.core.requireCompany(this.prisma, id)
    const since = new Date(Date.now() - DAY_MS)
    const [brief, founder, holdings, officers, products, soldToday, capacity, rating, account] = await Promise.all([
      this.core.brief(c),
      this.prisma.playerProfile.findUniqueOrThrow({ where: { id: c.founderId }, select: { id: true, username: true, avatar: true } }),
      this.prisma.shareHolding.findMany({ where: { companyId: id }, orderBy: [{ shares: 'desc' }, { updatedAt: 'asc' }], include: { holder: { select: { id: true, username: true, avatar: true } } } }),
      this.prisma.companyOfficer.findMany({ where: { companyId: id }, orderBy: { appointedAt: 'asc' }, include: { player: { select: { id: true, username: true, avatar: true } } } }),
      this.prisma.product.findMany({ where: { companyId: id }, orderBy: [{ active: 'desc' }, { createdAt: 'asc' }] }),
      this.prisma.sale.groupBy({ by: ['productId'], where: { sellerId: id, createdAt: { gt: since } }, _sum: { quantity: true } }),
      this.core.capacity(this.prisma, id),
      this.prisma.employerReview.aggregate({ where: { employerCompanyId: id }, _avg: { rating: true }, _count: true }),
      this.prisma.account.findUnique({ where: { companyId_kind: { companyId: id, kind: 'MAIN' } } }),
    ])
    const myShares = holdings.find((h) => h.holderId === actor.id)?.shares ?? 0
    const role = officers.find((o) => o.playerId === actor.id)?.role ?? null
    const insider = myShares > 0 || role !== null
    return {
      ...brief,
      description: c.description,
      founder,
      totalShares: c.totalShares,
      shareholders: holdings.map((h) => ({ player: h.holder, shares: h.shares, percent: sharePercent(h.shares, c.totalShares) })),
      managers: officers.filter((o) => o.role === 'MANAGER').map((o) => o.player),
      products: products.filter((p) => p.active || role !== null).map((p) => this.productDto(p, soldToday.find((s) => s.productId === p.id)?._sum.quantity ?? 0)),
      capacity: { daily: capacity.daily, usedToday: capacity.usedToday, contracts: capacity.contracts, activeContracts: capacity.activeContracts },
      treasury: insider && account ? { number: account.number, balance: account.balance.toString() } : null,
      rating: rating._avg.rating === null ? null : Math.round(rating._avg.rating * 10) / 10,
      reviewCount: rating._count,
      dissolvedAt: c.dissolvedAt?.toISOString() ?? null,
      viewer: { role, shares: myShares, canManage: role !== null && c.status === 'ACTIVE', isShareholder: myShares > 0, controls: myShares * 2 > c.totalShares },
    }
  }

  private productDto(p: { id: string; name: string; description: string; unit: string; price: bigint; active: boolean; totalSold: number }, soldToday: number): ProductDto {
    return { id: p.id, name: p.name, description: p.description, unit: p.unit, price: p.price.toString(), active: p.active, soldToday, totalSold: p.totalSold }
  }

  async update(userId: string, id: string, description: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockCompany(tx, id)
      await this.core.requireManage(tx, id, actor.id)
      await tx.company.update({ where: { id }, data: { description } })
      await this.audit.write({ actorUserId: userId, action: 'company.update', targetType: 'company', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  /** Ortak/yönetici şirkete sermaye koyar (geri alınamaz; kâr payı ya da tasfiye ile döner). */
  async deposit(userId: string, id: string, amount: number, idempotencyKey: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id)
      const c = await this.core.lockCompany(tx, id)
      await this.core.requireInsider(tx, id, actor.id)
      const main = await this.core.playerAccount(tx, actor.id)
      const company = await this.core.companyAccount(tx, id)
      const { replayed } = await this.ledger.post(tx, {
        type: 'COMPANY_DEPOSIT',
        idempotencyKey: `company-deposit:${actor.id}:${idempotencyKey}`,
        description: `${actor.username} → ${c.name} sermaye katkısı`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -BigInt(amount) },
          { accountId: company.id, amount: BigInt(amount) },
        ],
      })
      if (!replayed) await this.audit.write({ actorUserId: userId, action: 'company.deposit', targetType: 'company', targetId: id, client, meta: { amount } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Yöneticiler
  // ---------------------------------------------------------------------------

  async addManager(userId: string, id: string, username: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.core.lockCompany(tx, id)
      await this.core.requireCeo(tx, id, actor.id)
      const p = await this.core.playerByName(tx, username)
      if (await this.core.role(tx, id, p.id)) throw conflict('ALREADY_OFFICER', `${p.username} zaten şirket yönetiminde.`)
      if ((await tx.companyOfficer.count({ where: { companyId: id, role: 'MANAGER' } })) >= MAX_MANAGERS) throw conflict('TOO_MANY_MANAGERS', `En fazla ${MAX_MANAGERS} yönetici atanabilir.`)
      await tx.companyOfficer.create({ data: { companyId: id, playerId: p.id, role: 'MANAGER' } })
      await this.core.notifyPlayer(tx, p.id, { kind: 'company.manager', title: `${c.name} yöneticisi oldun`, body: `${actor.username} seni ${c.name} şirketine yönetici atadı. İşe alım, ürün ve sözleşmeleri yönetebilirsin.`, data: { companyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'company.manager_add', targetType: 'company', targetId: id, client, meta: { playerId: p.id } }, tx)
    })
    return this.detail(userId, id)
  }

  /** Genel müdür yöneticiyi görevden alır ya da yönetici kendisi ayrılır. */
  async removeManager(userId: string, id: string, playerId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.core.lockCompany(tx, id)
      if (playerId !== actor.id) await this.core.requireCeo(tx, id, actor.id)
      if ((await this.core.role(tx, id, playerId)) !== 'MANAGER') throw Errors.notFound('Bu oyuncu şirketin yöneticisi değil.')
      await tx.companyOfficer.delete({ where: { companyId_playerId: { companyId: id, playerId } } })
      if (playerId !== actor.id) await this.core.notifyPlayer(tx, playerId, { kind: 'company.manager_removed', title: `${c.name} yöneticiliğin sona erdi`, body: `${actor.username} seni yöneticilikten aldı.`, data: { companyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'company.manager_remove', targetType: 'company', targetId: id, client, meta: { playerId } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Ürün ve hizmetler
  // ---------------------------------------------------------------------------

  async createProduct(userId: string, id: string, input: Required<ProductInput>, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockCompany(tx, id)
      await this.core.requireManage(tx, id, actor.id)
      if ((await tx.product.count({ where: { companyId: id, active: true } })) >= MAX_PRODUCTS) throw conflict('TOO_MANY_PRODUCTS', `Bir şirketin en fazla ${MAX_PRODUCTS} satıştaki ürünü olabilir.`)
      const p = await tx.product.create({ data: { companyId: id, name: input.name, description: input.description, unit: input.unit, price: BigInt(input.price) } })
      await this.audit.write({ actorUserId: userId, action: 'company.product_create', targetType: 'product', targetId: p.id, client, meta: { price: input.price } }, tx)
    })
    return this.detail(userId, id)
  }

  async updateProduct(userId: string, productId: string, input: { price?: number; active?: boolean }, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const p0 = await this.prisma.product.findUnique({ where: { id: productId } })
    if (!p0) throw Errors.notFound('Ürün bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockCompany(tx, p0.companyId)
      await this.core.requireManage(tx, p0.companyId, actor.id)
      if (input.active === true && !p0.active && (await tx.product.count({ where: { companyId: p0.companyId, active: true } })) >= MAX_PRODUCTS) {
        throw conflict('TOO_MANY_PRODUCTS', `Bir şirketin en fazla ${MAX_PRODUCTS} satıştaki ürünü olabilir.`)
      }
      await tx.product.update({ where: { id: productId }, data: { ...(input.price ? { price: BigInt(input.price) } : {}), ...(input.active !== undefined ? { active: input.active } : {}) } })
      await this.audit.write({ actorUserId: userId, action: 'company.product_update', targetType: 'product', targetId: productId, client, meta: input }, tx)
    })
    return this.detail(userId, p0.companyId)
  }

  /**
   * Ürün/hizmet satın alma. Alıcı oyuncunun kendisi ya da yöneticisi olduğu başka bir şirket.
   * Günlük satış kapasitesi çalışan sayısına bağlıdır; aşılırsa satış yapılmaz. Alıcı %transfer vergisini öder.
   */
  async purchase(userId: string, productId: string, input: PurchaseInput, client: ClientInfo): Promise<PurchaseResultDto> {
    const actor = await this.players.requireProfile(userId)
    const product = await this.prisma.product.findUnique({ where: { id: productId } })
    if (!product) throw Errors.notFound('Ürün bulunamadı.')
    const key = `purchase:${actor.id}:${input.idempotencyKey}`
    const saleId = await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id)
      await this.core.lockCompanies(tx, product.companyId, ...(input.asCompanyId ? [input.asCompanyId] : []))
      const prior = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, select: { id: true } })
      if (prior) return (await tx.sale.findUniqueOrThrow({ where: { transactionId: prior.id }, select: { id: true } })).id
      const seller = await this.core.requireCompany(tx, product.companyId)
      if (seller.status !== 'ACTIVE') throw conflict('COMPANY_DISSOLVED', 'Bu şirket kapanmış.')
      const p = await tx.product.findUniqueOrThrow({ where: { id: productId } })
      if (!p.active) throw conflict('PRODUCT_INACTIVE', 'Bu ürün şu anda satışta değil.')
      let buyer: Party = { type: 'PLAYER', id: actor.id }
      if (input.asCompanyId) {
        if (input.asCompanyId === seller.id) throw Errors.badRequest('SELF_PURCHASE', 'Şirket kendi ürününü satın alamaz.')
        await this.core.requireManage(tx, input.asCompanyId, actor.id)
        buyer = { type: 'COMPANY', id: input.asCompanyId }
      } else if (await this.core.canManage(tx, seller.id, actor.id)) {
        throw Errors.badRequest('SELF_PURCHASE', 'Yöneticisi olduğunuz şirketten kendi adınıza alım yapamazsınız.')
      }
      const cap = await this.core.capacity(tx, seller.id)
      if (cap.usedToday + input.quantity > cap.daily) {
        throw conflict('CAPACITY_EXCEEDED', `${seller.name} son 24 saatte ${cap.usedToday}/${cap.daily} satış kapasitesini kullandı. Kapasite çalışan sayısıyla artar.`)
      }
      const total = p.price * BigInt(input.quantity)
      const { transferTaxBps } = await this.tax.policy(tx)
      const tax = taxOf(total, transferTaxBps)
      const from = await this.core.partyAccountId(tx, buyer)
      if ((await this.core.lockedBalance(tx, from)) < total + tax) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Bakiye yetersiz: ${formatAkce(total + tax)} gerekir (vergi dahil).`)
      const buyerRef = await this.core.partyRef(tx, buyer)
      const lines: LedgerLine[] = [
        { accountId: from, amount: -(total + tax) },
        { accountId: (await this.core.companyAccount(tx, seller.id)).id, amount: total },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      const { transaction } = await this.ledger.post(tx, {
        type: 'COMPANY_SALE',
        idempotencyKey: key,
        description: `${buyerRef.name} ← ${seller.name}: ${input.quantity} ${p.unit} ${p.name}`,
        initiatedByUserId: userId,
        lines,
      })
      const sale = await tx.sale.create({
        data: {
          productId,
          sellerId: seller.id,
          buyerType: buyer.type,
          buyerPlayerId: buyer.type === 'PLAYER' ? buyer.id : null,
          buyerCompanyId: buyer.type === 'COMPANY' ? buyer.id : null,
          actorId: actor.id,
          quantity: input.quantity,
          unitPrice: p.price,
          total,
          transactionId: transaction.id,
        },
      })
      await tx.product.update({ where: { id: productId }, data: { totalSold: { increment: input.quantity } } })
      await this.core.notifyOfficers(tx, seller.id, { kind: 'company.sale', title: `Satış: ${p.name}`, body: `${buyerRef.name}, ${input.quantity} ${p.unit} ${p.name} satın aldı (${formatAkce(total)}).`, data: { companyId: seller.id } }, actor.id)
      await this.audit.write({ actorUserId: userId, action: 'company.purchase', targetType: 'product', targetId: productId, client, meta: { quantity: input.quantity, total: total.toString(), buyer } }, tx)
      return sale.id
    })
    const s = await this.prisma.sale.findUniqueOrThrow({ where: { id: saleId }, include: { product: true } })
    const buyer: Party = s.buyerType === 'PLAYER' ? { type: 'PLAYER', id: s.buyerPlayerId! } : { type: 'COMPANY', id: s.buyerCompanyId! }
    const buyerAccount = await this.core.partyAccountId(this.prisma, buyer)
    const entry = await this.prisma.ledgerEntry.findFirst({ where: { transactionId: s.transactionId, accountId: buyerAccount } })
    const paid = -(entry?.amount ?? 0n)
    const balance = (await this.prisma.account.findUniqueOrThrow({ where: { id: buyerAccount } })).balance
    return { saleId: s.id, product: s.product.name, quantity: s.quantity, total: s.total.toString(), tax: (paid - s.total).toString(), buyer: await this.core.partyRef(this.prisma, buyer), balance: balance.toString() }
  }

  // ---------------------------------------------------------------------------
  // Hisse devri (bedelsiz)
  // ---------------------------------------------------------------------------

  async transferShares(userId: string, id: string, to: string, shares: number, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.core.lockCompany(tx, id)
      const target = await this.core.playerByName(tx, to)
      if (target.id === actor.id) throw Errors.badRequest('SELF_TRANSFER', 'Hisseyi kendinize devredemezsiniz.')
      await this.core.moveShares(tx, c, actor.id, target.id, shares)
      await tx.shareTrade.create({ data: { companyId: id, buyerId: target.id, sellerId: actor.id, shares, pricePerShare: 0n } })
      await this.core.notifyPlayer(tx, target.id, { kind: 'company.shares_in', title: `${c.name} hissesi devredildi`, body: `${actor.username} sana ${shares} adet ${c.name} hissesi devretti (${sharePercent(shares, c.totalShares)}).`, data: { companyId: id } })
      await this.audit.write({ actorUserId: userId, action: 'company.share_transfer', targetType: 'company', targetId: id, client, meta: { to: target.id, shares } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Ortaklar kurulu kararları
  // ---------------------------------------------------------------------------

  async proposals(userId: string, id: string): Promise<ProposalDto[]> {
    const actor = await this.players.requireProfile(userId)
    const c = await this.core.requireCompany(this.prisma, id)
    // Kapanmış şirketin karar geçmişi herkese açıktır (ortaklık kayıtları tasfiyede silinir)
    if (c.status === 'ACTIVE') await this.core.requireInsider(this.prisma, id, actor.id)
    await this.expireProposals(id)
    const rows = await this.prisma.companyProposal.findMany({ where: { companyId: id }, orderBy: { createdAt: 'desc' }, take: 30 })
    return this.proposalDtos(rows, c, actor.id)
  }

  private async proposalDtos(rows: CompanyProposal[], c: Company, viewerId: string): Promise<ProposalDto[]> {
    const ids = rows.map((r) => r.id)
    const [votes, holdings, people] = await Promise.all([
      this.prisma.proposalVote.findMany({ where: { proposalId: { in: ids } } }),
      this.prisma.shareHolding.findMany({ where: { companyId: c.id } }),
      this.prisma.playerProfile.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.proposerId, r.targetId].filter((x): x is string => !!x)))] } }, select: { id: true, username: true } }),
    ])
    const sharesOf = (pid: string) => holdings.find((h) => h.holderId === pid)?.shares ?? 0
    const viewerShares = sharesOf(viewerId)
    return rows.map((r) => {
      const v = votes.filter((x) => x.proposalId === r.id)
      const tally = (approve: boolean) => v.filter((x) => x.approve === approve).reduce((s, x) => s + sharesOf(x.voterId), 0)
      const mine = v.find((x) => x.voterId === viewerId)
      return {
        id: r.id,
        kind: r.kind,
        status: r.status,
        proposer: people.find((p) => p.id === r.proposerId)!,
        target: r.targetId ? (people.find((p) => p.id === r.targetId) ?? null) : null,
        amount: r.amount?.toString() ?? null,
        note: r.note,
        yesShares: tally(true),
        noShares: tally(false),
        totalShares: c.totalShares,
        myVote: mine ? mine.approve : null,
        canVote: r.status === 'OPEN' && viewerShares > 0,
        canCancel: r.status === 'OPEN' && r.proposerId === viewerId,
        expiresAt: r.expiresAt.toISOString(),
        createdAt: r.createdAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
      }
    })
  }

  async createProposal(userId: string, id: string, input: Required<Omit<ProposalInput, 'ceoUsername' | 'amount'>> & Pick<ProposalInput, 'ceoUsername' | 'amount'>, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.core.lockCompany(tx, id)
      if ((await this.core.shares(tx, id, actor.id)) <= 0) throw Errors.forbidden('Karar önerisini yalnızca şirket ortakları verebilir.')
      let targetId: string | null = null
      if (input.kind === 'APPOINT_CEO') {
        const t = await this.core.playerByName(tx, input.ceoUsername!)
        await this.checkCeoCandidate(tx, c, t.id)
        targetId = t.id
      }
      if (input.kind === 'DIVIDEND') {
        const bal = (await this.core.companyAccount(tx, id)).balance
        if (BigInt(input.amount!) > bal) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Şirket kasasında ${formatAkce(bal)} var; daha fazlası dağıtılamaz.`)
      }
      let p: CompanyProposal
      try {
        p = await tx.companyProposal.create({
          data: { companyId: id, proposerId: actor.id, kind: input.kind, targetId, amount: input.amount ? BigInt(input.amount) : null, note: input.note, expiresAt: new Date(Date.now() + PROPOSAL_TTL_DAYS * DAY_MS) },
        })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('PROPOSAL_EXISTS', 'Bu türde oylaması süren bir karar zaten var.')
        throw e
      }
      await tx.proposalVote.create({ data: { proposalId: p.id, voterId: actor.id, approve: true } })
      await this.audit.write({ actorUserId: userId, action: 'company.proposal_create', targetType: 'company_proposal', targetId: p.id, client, meta: { kind: input.kind } }, tx)
      const passed = await this.tallyAndApply(tx, c, p)
      if (!passed) {
        await this.core.notifyShareholders(tx, id, { kind: 'company.proposal', title: `${c.name}: oylama başladı`, body: `${actor.username} “${PROPOSAL_KIND_INFO[input.kind].name}” önerdi. ${PROPOSAL_TTL_DAYS} gün içinde oy verin.`, data: { companyId: id } }, actor.id)
      }
    })
    return this.proposals(userId, id)
  }

  async vote(userId: string, proposalId: string, approve: boolean, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const p0 = await this.prisma.companyProposal.findUnique({ where: { id: proposalId } })
    if (!p0) throw Errors.notFound('Karar bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      const c = await this.core.lockCompany(tx, p0.companyId)
      const p = await tx.companyProposal.findUniqueOrThrow({ where: { id: proposalId } })
      if (p.status !== 'OPEN') throw conflict('PROPOSAL_CLOSED', 'Bu oylama sona erdi.')
      if (p.expiresAt <= new Date()) {
        await tx.companyProposal.update({ where: { id: p.id }, data: { status: 'EXPIRED', decidedAt: new Date() } })
        return
      }
      if ((await this.core.shares(tx, c.id, actor.id)) <= 0) throw Errors.forbidden('Yalnızca ortaklar oy verebilir.')
      await tx.proposalVote.upsert({ where: { proposalId_voterId: { proposalId, voterId: actor.id } }, create: { proposalId, voterId: actor.id, approve }, update: { approve } })
      await this.audit.write({ actorUserId: userId, action: 'company.vote', targetType: 'company_proposal', targetId: proposalId, client, meta: { approve } }, tx)
      await this.tallyAndApply(tx, c, p)
    })
    return this.proposals(userId, p0.companyId)
  }

  async cancelProposal(userId: string, proposalId: string) {
    const actor = await this.players.requireProfile(userId)
    const p0 = await this.prisma.companyProposal.findUnique({ where: { id: proposalId } })
    if (!p0 || p0.proposerId !== actor.id) throw Errors.notFound('Karar bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockCompany(tx, p0.companyId, { active: false })
      const p = await tx.companyProposal.findUniqueOrThrow({ where: { id: proposalId } })
      if (p.status !== 'OPEN') throw conflict('PROPOSAL_CLOSED', 'Bu oylama sona erdi.')
      await tx.companyProposal.update({ where: { id: proposalId }, data: { status: 'CANCELLED', decidedAt: new Date() } })
    })
  }

  private async checkCeoCandidate(tx: Tx, c: Company, playerId: string) {
    if ((await this.core.role(tx, c.id, playerId)) === 'CEO') throw conflict('ALREADY_CEO', 'Bu oyuncu zaten genel müdür.')
    const ceoOf = await tx.companyOfficer.count({ where: { playerId, role: 'CEO', company: { status: 'ACTIVE' } } })
    if (ceoOf >= MAX_COMPANIES_AS_CEO) throw conflict('TOO_MANY_COMPANIES', `Bu oyuncu zaten ${MAX_COMPANIES_AS_CEO} şirketin genel müdürü.`)
    if (await tx.employmentContract.count({ where: { employeeId: playerId, employerCompanyId: c.id, status: 'ACTIVE' } })) {
      throw conflict('IS_EMPLOYEE', 'Bu oyuncu şirketin çalışanı; genel müdür olmadan önce iş sözleşmesi sona ermeli.')
    }
  }

  /** Oyları güncel hisselerle sayar; evet > yarı ise uygular, hayır ≥ yarı ise reddeder. Uygulandıysa true. */
  private async tallyAndApply(tx: Tx, c: Company, p: CompanyProposal) {
    const [votes, holdings] = await Promise.all([tx.proposalVote.findMany({ where: { proposalId: p.id } }), tx.shareHolding.findMany({ where: { companyId: c.id } })])
    const sharesOf = (id: string) => holdings.find((h) => h.holderId === id)?.shares ?? 0
    const yes = votes.filter((v) => v.approve).reduce((s, v) => s + sharesOf(v.voterId), 0)
    const no = votes.filter((v) => !v.approve).reduce((s, v) => s + sharesOf(v.voterId), 0)
    if (no * 2 >= c.totalShares) {
      await tx.companyProposal.update({ where: { id: p.id }, data: { status: 'REJECTED', decidedAt: new Date() } })
      await this.core.notifyShareholders(tx, c.id, { kind: 'company.proposal_result', title: `${c.name}: öneri reddedildi`, body: `“${PROPOSAL_KIND_INFO[p.kind].name}” önerisi hisselerin en az yarısının oyuyla reddedildi.`, data: { companyId: c.id } })
      return false
    }
    if (yes * 2 <= c.totalShares) return false
    const now = new Date()
    if (p.kind === 'APPOINT_CEO') {
      await this.checkCeoCandidate(tx, c, p.targetId!)
      const old = await tx.companyOfficer.findFirst({ where: { companyId: c.id, role: 'CEO' } })
      if (old) await tx.companyOfficer.delete({ where: { id: old.id } })
      await tx.companyOfficer.deleteMany({ where: { companyId: c.id, playerId: p.targetId! } })
      await tx.companyOfficer.create({ data: { companyId: c.id, playerId: p.targetId!, role: 'CEO' } })
      const t = await tx.playerProfile.findUniqueOrThrow({ where: { id: p.targetId! }, select: { username: true } })
      await this.core.notifyPlayer(tx, p.targetId!, { kind: 'company.ceo', title: `${c.name} genel müdürü oldun`, body: 'Ortaklar kurulu seni şirketin genel müdürü olarak atadı.', data: { companyId: c.id } })
      if (old && old.playerId !== p.targetId) await this.core.notifyPlayer(tx, old.playerId, { kind: 'company.ceo_replaced', title: `${c.name} genel müdürlüğün sona erdi`, body: `Ortaklar kurulu ${t.username} adlı oyuncuyu genel müdür atadı.`, data: { companyId: c.id } })
      await this.core.record(tx, { kind: 'company.ceo', title: `${c.name}: yeni genel müdür ${t.username}`, body: 'Ortaklar kurulunun kararıyla şirketin yönetimi değişti.', actorProfileId: p.targetId })
    }
    if (p.kind === 'DIVIDEND') {
      const account = await this.core.companyAccount(tx, c.id)
      const bal = await this.core.lockedBalance(tx, account.id)
      if (bal < p.amount!) {
        await tx.companyProposal.update({ where: { id: p.id }, data: { status: 'REJECTED', decidedAt: now, note: `${p.note} [Kasa yetersiz: ${formatAkce(bal)}]`.slice(0, 280).trim() } })
        await this.core.notifyShareholders(tx, c.id, { kind: 'company.proposal_result', title: `${c.name}: kâr payı dağıtılamadı`, body: `Öneri kabul edildi ama kasada ${formatAkce(bal)} kaldığı için ${formatAkce(p.amount!)} dağıtılamadı.`, data: { companyId: c.id } })
        return false
      }
      await this.distribute(tx, c, account.id, p.amount!, 'DIVIDEND', `dividend:${p.id}`, true)
      await this.core.record(tx, { kind: 'company.dividend', title: `${c.name} kâr payı dağıttı`, body: `Ortaklara toplam ${formatAkce(p.amount!)} kâr payı ödendi.` })
    }
    await tx.companyProposal.update({ where: { id: p.id }, data: { status: 'PASSED', decidedAt: now } })
    if (p.kind === 'DISSOLVE') await this.dissolve(tx, c, p.id)
    else await this.core.notifyShareholders(tx, c.id, { kind: 'company.proposal_result', title: `${c.name}: karar kabul edildi`, body: `“${PROPOSAL_KIND_INFO[p.kind].name}” hisselerin çoğunluğunun oyuyla kabul edildi ve uygulandı.`, data: { companyId: c.id } })
    return true
  }

  /** Kasadan ortaklara hisse oranında dağıtım (kâr payında gelir vergisi kesilir). */
  private async distribute(tx: Tx, c: Company, fromAccountId: string, amount: bigint, type: 'DIVIDEND' | 'COMPANY_LIQUIDATION', idempotencyKey: string, taxed: boolean) {
    const holdings = await tx.shareHolding.findMany({ where: { companyId: c.id } })
    const parts = distributeProRata(amount, holdings.map((h) => ({ id: h.holderId, shares: h.shares })))
    if (!parts.length) return
    const { incomeTaxBps } = await this.tax.policy(tx)
    const lines: LedgerLine[] = [{ accountId: fromAccountId, amount: -amount }]
    let taxTotal = 0n
    for (const part of parts) {
      const t = taxed ? taxOf(part.amount, incomeTaxBps) : 0n
      taxTotal += t
      if (part.amount - t > 0n) lines.push({ accountId: (await this.core.playerAccount(tx, part.id)).id, amount: part.amount - t })
    }
    if (taxTotal > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: taxTotal })
    await this.ledger.post(tx, {
      type,
      idempotencyKey,
      description: `${c.name} ${type === 'DIVIDEND' ? 'kâr payı' : 'tasfiye payı'}${taxTotal > 0n ? ` · gelir vergisi ${formatAkce(taxTotal)}` : ''}`,
      lines: mergeLines(lines),
    })
    for (const part of parts) {
      await this.core.notifyPlayer(tx, part.id, {
        kind: type === 'DIVIDEND' ? 'company.dividend' : 'company.liquidation',
        title: `${c.name}: ${type === 'DIVIDEND' ? 'kâr payı' : 'tasfiye payı'} yattı`,
        body: `Hesabına ${formatAkce(part.amount - (taxed ? taxOf(part.amount, incomeTaxBps) : 0n))} yattı${taxed ? ' (gelir vergisi kesildi)' : ''}.`,
        data: { companyId: c.id },
      })
    }
  }

  /** Tasfiye: iş ilişkileri ve sözleşmeler biter, kasa ortaklara dağıtılır, hisseler silinir. */
  private async dissolve(tx: Tx, c: Company, proposalId: string) {
    const now = new Date()
    await this.payroll.closeAllForCompany(tx, c.id)
    await this.payroll.settleArrearsForCompany(tx, c.id)
    const contracts = await tx.tradeContract.findMany({ where: { status: { in: ['PROPOSED', 'ACTIVE'] }, OR: [{ payerCompanyId: c.id }, { payeeCompanyId: c.id }] } })
    for (const tc of contracts) {
      await tx.tradeContract.update({ where: { id: tc.id }, data: { status: 'DISSOLVED', closedAt: now, nextDueAt: null } })
      await tx.tradeContractEvent.create({ data: { contractId: tc.id, kind: 'DISSOLVED', text: `${c.name} kapandığı için sözleşme sona erdi.` } })
      const other: Party =
        tc.payerCompanyId === c.id
          ? tc.payeeType === 'PLAYER' ? { type: 'PLAYER', id: tc.payeePlayerId! } : { type: 'COMPANY', id: tc.payeeCompanyId! }
          : tc.payerType === 'PLAYER' ? { type: 'PLAYER', id: tc.payerPlayerId! } : { type: 'COMPANY', id: tc.payerCompanyId! }
      await this.core.notifyParty(tx, other, { kind: 'trade.dissolved', title: `Sözleşme sona erdi: ${tc.title}`, body: `${c.name} kapandığı için sözleşme sona erdi.`, data: { contractId: tc.id } })
    }
    await tx.shareOrder.updateMany({ where: { companyId: c.id, status: 'OPEN' }, data: { status: 'CANCELLED', closedAt: now } })
    await tx.companyProposal.updateMany({ where: { companyId: c.id, status: 'OPEN', id: { not: proposalId } }, data: { status: 'CANCELLED', decidedAt: now } })
    await tx.product.updateMany({ where: { companyId: c.id }, data: { active: false } })
    const account = await this.core.companyAccount(tx, c.id)
    const bal = await this.core.lockedBalance(tx, account.id)
    if (bal > 0n) await this.distribute(tx, c, account.id, bal, 'COMPANY_LIQUIDATION', `liquidation:${c.id}`, false)
    await tx.shareHolding.deleteMany({ where: { companyId: c.id } })
    await tx.companyOfficer.deleteMany({ where: { companyId: c.id } })
    await tx.company.update({ where: { id: c.id }, data: { status: 'DISSOLVED', totalShares: 0, dissolvedAt: now } })
    await this.core.record(tx, { kind: 'company.dissolved', title: `${c.name} kapandı`, body: `Ortaklar kurulu şirketi tasfiye etti; kasadaki ${formatAkce(bal)} ortaklara dağıtıldı.`, importance: 2 })
  }

  async expireProposals(companyId?: string) {
    await this.prisma.companyProposal.updateMany({ where: { status: 'OPEN', expiresAt: { lte: new Date() }, ...(companyId ? { companyId } : {}) }, data: { status: 'EXPIRED', decidedAt: new Date() } })
  }

  // ---------------------------------------------------------------------------
  // Rapor ve döküm
  // ---------------------------------------------------------------------------

  async report(userId: string, id: string, days: number): Promise<CompanyReportDto> {
    const actor = await this.players.requireProfile(userId)
    await this.core.requireCompany(this.prisma, id)
    await this.core.requireInsider(this.prisma, id, actor.id)
    const account = await this.core.companyAccount(this.prisma, id)
    const rows = await this.prisma.$queryRaw<Array<{ type: LedgerTxType; income: bigint; expense: bigint }>>`
      SELECT t.type::text AS type,
        coalesce(sum(e.amount) FILTER (WHERE e.amount > 0), 0)::bigint AS income,
        coalesce(-sum(e.amount) FILTER (WHERE e.amount < 0), 0)::bigint AS expense
      FROM ledger_entries e JOIN ledger_transactions t ON t.id = e.transaction_id
      WHERE e.account_id = ${account.id}::uuid AND e.created_at > now() - make_interval(days => ${days}::int)
      GROUP BY t.type`
    const label = (t: LedgerTxType) => TX_LABEL[t] ?? t
    const income = rows.filter((r) => r.income > 0n).map((r) => ({ type: r.type, label: label(r.type), amount: r.income.toString() }))
    const expense = rows.filter((r) => r.expense > 0n).map((r) => ({ type: r.type, label: label(r.type), amount: r.expense.toString() }))
    const ti = rows.reduce((s, r) => s + r.income, 0n)
    const te = rows.reduce((s, r) => s + r.expense, 0n)
    return { days, income, expense, totalIncome: ti.toString(), totalExpense: te.toString(), net: (ti - te).toString(), balance: account.balance.toString() }
  }

  async statement(userId: string, id: string, limit: number, before?: bigint) {
    const actor = await this.players.requireProfile(userId)
    await this.core.requireCompany(this.prisma, id)
    await this.core.requireInsider(this.prisma, id, actor.id)
    const account = await this.core.companyAccount(this.prisma, id)
    return this.ledger.statement(account.id, limit, before)
  }
}
