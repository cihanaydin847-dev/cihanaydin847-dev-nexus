import { Injectable } from '@nestjs/common'
import { formatAkce, sharePercent, taxOf, type MarketCompanyDto, type MarketRowDto, type SellOrderInput, type ShareOrderDto } from '@hanedan/shared'
import { PrismaService } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService, type LedgerLine } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { CompanyCoreService } from './company-core.service.js'
import type { ShareOrder } from '../generated/prisma/client.js'

const conflict = Errors.conflict

/**
 * HİSSE PİYASASI — ortaklar hisselerini fiyat belirleyerek satışa çıkarır; alıcı emrin tamamını ya da bir kısmını alır.
 * Alıcı bedel + %transfer vergisini öder, satıcı bedeli alır. Satıştaki hisseler devredilemez; hisseler yalnızca
 * oyuncular arasında el değiştirir (şirket yeni hisse basmaz). Şirket satın almak = hisselerin çoğunluğunu almak.
 */
@Injectable()
export class MarketService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CompanyCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  async list(): Promise<MarketRowDto[]> {
    const companies = await this.prisma.company.findMany({ where: { status: 'ACTIVE' }, orderBy: { createdAt: 'asc' }, take: 200 })
    if (!companies.length) return []
    const ids = companies.map((c) => c.id)
    const day = new Date(Date.now() - 86_400_000)
    const [briefs, asks, volume, before] = await Promise.all([
      this.core.briefs(companies),
      this.prisma.shareOrder.groupBy({ by: ['companyId'], where: { companyId: { in: ids }, status: 'OPEN' }, _min: { pricePerShare: true }, _sum: { shares: true } }),
      this.prisma.shareTrade.groupBy({ by: ['companyId'], where: { companyId: { in: ids }, pricePerShare: { gt: 0 }, createdAt: { gt: day } }, _sum: { shares: true } }),
      this.prisma.$queryRaw<Array<{ company_id: string; price: bigint }>>`
        SELECT DISTINCT ON (company_id) company_id::text, price_per_share AS price FROM share_trades
        WHERE company_id = ANY(${ids}::uuid[]) AND price_per_share > 0 AND created_at <= ${day} ORDER BY company_id, created_at DESC`,
    ])
    return briefs.map((b) => {
      const a = asks.find((x) => x.companyId === b.id)
      const prev = before.find((x) => x.company_id === b.id)?.price
      return {
        company: b,
        bestAsk: a?._min.pricePerShare?.toString() ?? null,
        sharesForSale: a?._sum.shares ?? 0,
        volume24h: volume.find((x) => x.companyId === b.id)?._sum.shares ?? 0,
        change24h: prev && b.lastPrice ? (BigInt(b.lastPrice) - prev).toString() : null,
      }
    })
  }

  private orderDtos(rows: Array<ShareOrder & { seller: { id: string; username: string }; company: { id: string; name: string } }>, viewerId: string): ShareOrderDto[] {
    return rows.map((o) => ({
      id: o.id,
      company: o.company,
      seller: o.seller,
      shares: o.shares,
      pricePerShare: o.pricePerShare.toString(),
      status: o.status,
      mine: o.sellerId === viewerId,
      createdAt: o.createdAt.toISOString(),
    }))
  }

  async company(userId: string, companyId: string): Promise<MarketCompanyDto> {
    const actor = await this.players.requireProfile(userId)
    const c = await this.core.requireCompany(this.prisma, companyId)
    const [brief, orders, trades, myShares, myListed, tax] = await Promise.all([
      this.core.brief(c),
      this.prisma.shareOrder.findMany({
        where: { companyId, status: 'OPEN' },
        orderBy: [{ pricePerShare: 'asc' }, { createdAt: 'asc' }],
        take: 50,
        include: { seller: { select: { id: true, username: true } }, company: { select: { id: true, name: true } } },
      }),
      this.prisma.shareTrade.findMany({ where: { companyId }, orderBy: { createdAt: 'desc' }, take: 20, include: { buyer: { select: { username: true } }, seller: { select: { username: true } } } }),
      this.core.shares(this.prisma, companyId, actor.id),
      this.core.listed(this.prisma, companyId, actor.id),
      this.tax.policy(),
    ])
    return {
      company: { ...brief, totalShares: c.totalShares },
      orders: this.orderDtos(orders, actor.id),
      trades: trades.map((t) => ({ id: t.id, buyer: t.buyer.username, seller: t.seller.username, shares: t.shares, pricePerShare: t.pricePerShare.toString(), createdAt: t.createdAt.toISOString() })),
      myShares,
      myListed,
      tax: { transferTaxBps: tax.transferTaxBps },
    }
  }

  async myOrders(userId: string): Promise<ShareOrderDto[]> {
    const actor = await this.players.requireProfile(userId)
    const rows = await this.prisma.shareOrder.findMany({
      where: { sellerId: actor.id },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 50,
      include: { seller: { select: { id: true, username: true } }, company: { select: { id: true, name: true } } },
    })
    return this.orderDtos(rows, actor.id)
  }

  async createOrder(userId: string, input: SellOrderInput, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const c = await this.core.lockCompany(tx, input.companyId)
      const held = await this.core.shares(tx, c.id, actor.id)
      const listed = await this.core.listed(tx, c.id, actor.id)
      if (held - listed < input.shares) throw Errors.unprocessable('INSUFFICIENT_SHARES', `Satışa çıkarılabilir hisseniz ${held - listed} adet.`)
      const o = await tx.shareOrder.create({ data: { companyId: c.id, sellerId: actor.id, shares: input.shares, pricePerShare: BigInt(input.pricePerShare) } })
      await this.audit.write({ actorUserId: userId, action: 'market.order_create', targetType: 'share_order', targetId: o.id, client, meta: { shares: input.shares, price: input.pricePerShare } }, tx)
    })
    return this.company(userId, input.companyId)
  }

  async cancelOrder(userId: string, orderId: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const o0 = await this.prisma.shareOrder.findUnique({ where: { id: orderId } })
    if (!o0 || o0.sellerId !== actor.id) throw Errors.notFound('Emir bulunamadı.')
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockCompany(tx, o0.companyId, { active: false })
      const o = await tx.shareOrder.findUniqueOrThrow({ where: { id: orderId } })
      if (o.status !== 'OPEN') throw conflict('ORDER_CLOSED', 'Bu emir artık açık değil.')
      await tx.shareOrder.update({ where: { id: orderId }, data: { status: 'CANCELLED', closedAt: new Date() } })
      await this.audit.write({ actorUserId: userId, action: 'market.order_cancel', targetType: 'share_order', targetId: orderId, client }, tx)
    })
    return this.company(userId, o0.companyId)
  }

  async buy(userId: string, orderId: string, shares: number, idempotencyKey: string, client: ClientInfo) {
    const actor = await this.players.requireProfile(userId)
    const o0 = await this.prisma.shareOrder.findUnique({ where: { id: orderId } })
    if (!o0) throw Errors.notFound('Emir bulunamadı.')
    if (o0.sellerId === actor.id) throw Errors.badRequest('OWN_ORDER', 'Kendi emrinizden hisse alamazsınız.')
    const key = `share-buy:${actor.id}:${idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id, o0.sellerId)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, select: { id: true } })) return
      const c = await this.core.lockCompany(tx, o0.companyId)
      await tx.$queryRaw`SELECT id FROM share_orders WHERE id = ${orderId}::uuid FOR UPDATE`
      const o = await tx.shareOrder.findUniqueOrThrow({ where: { id: orderId } })
      if (o.status !== 'OPEN') throw conflict('ORDER_CLOSED', 'Bu emir artık açık değil.')
      if (shares > o.shares) throw conflict('NOT_ENOUGH_SHARES', `Bu emirde ${o.shares} hisse kaldı.`)
      const cost = o.pricePerShare * BigInt(shares)
      const { transferTaxBps } = await this.tax.policy(tx)
      const tax = taxOf(cost, transferTaxBps)
      const buyerAcc = await this.core.playerAccount(tx, actor.id)
      if ((await this.core.lockedBalance(tx, buyerAcc.id)) < cost + tax) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Bakiye yetersiz: ${formatAkce(cost + tax)} gerekir (vergi dahil).`)
      const sellerAcc = await this.core.playerAccount(tx, o.sellerId)
      const seller = await tx.playerProfile.findUniqueOrThrow({ where: { id: o.sellerId }, select: { username: true } })
      const lines: LedgerLine[] = [
        { accountId: buyerAcc.id, amount: -(cost + tax) },
        { accountId: sellerAcc.id, amount: cost },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      const { transaction } = await this.ledger.post(tx, {
        type: 'SHARE_TRADE',
        idempotencyKey: key,
        description: `${c.name}: ${shares} hisse × ${formatAkce(o.pricePerShare)} (${seller.username} → ${actor.username})`,
        initiatedByUserId: userId,
        lines,
      })
      // Emirdeki hisseler "satışta" sayıldığı için önce emir azaltılır, sonra hisse aktarılır
      const left = o.shares - shares
      await tx.shareOrder.update({ where: { id: o.id }, data: left > 0 ? { shares: left } : { shares: 0, status: 'FILLED', closedAt: new Date() } })
      await this.core.moveShares(tx, c, o.sellerId, actor.id, shares)
      await tx.shareTrade.create({ data: { companyId: c.id, orderId: o.id, buyerId: actor.id, sellerId: o.sellerId, shares, pricePerShare: o.pricePerShare, transactionId: transaction.id } })
      await this.core.notifyPlayer(tx, o.sellerId, {
        kind: 'market.sold',
        title: `${c.name} hisseniz satıldı`,
        body: `${actor.username}, ${shares} hissenizi ${formatAkce(cost)} karşılığında aldı (${sharePercent(shares, c.totalShares)}).${left > 0 ? ` Emirde ${left} hisse kaldı.` : ''}`,
        data: { companyId: c.id },
      })
      await this.audit.write({ actorUserId: userId, action: 'market.buy', targetType: 'share_order', targetId: o.id, client, meta: { shares, cost: cost.toString() } }, tx)
    })
    return this.company(userId, o0.companyId)
  }
}
