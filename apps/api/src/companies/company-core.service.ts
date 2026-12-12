import { Injectable } from '@nestjs/common'
import { contractCapacity, dailyCapacity, type CompanyBriefDto, type CompanyOfficerRole, type PartyType, type TradePartyDto } from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { Errors } from '../common/app-exception.js'
import { usernameKey } from '../common/turkish.js'
import { NotificationsService } from '../notifications/notifications.service.js'
import { WorldService } from '../world/world.service.js'
import { SeasonsService } from '../seasons/seasons.service.js'
import type { Company } from '../generated/prisma/client.js'

type Db = Tx | PrismaService
export type Party = { type: PartyType; id: string }

export function companyNameKey(name: string) {
  return usernameKey(name).replace(/\s+/g, ' ')
}

/**
 * Şirket sisteminin ortak yardımcıları: kilitler, yetki denetimi, hisse aktarımı, bildirimler, özet bilgiler.
 * Kilit sırası her yerde aynıdır: önce oyuncu kilitleri (kimliğe göre sıralı), sonra şirket kilidi, sonra satırlar.
 */
@Injectable()
export class CompanyCoreService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
    private readonly world: WorldService,
    private readonly seasons: SeasonsService,
  ) {}

  async lockPlayers(tx: Tx, ...ids: string[]) {
    for (const id of [...new Set(ids)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:player:' + id}))`
  }

  async lockCompanies(tx: Tx, ...ids: string[]) {
    for (const id of [...new Set(ids)].sort()) await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:company:' + id}))`
  }

  /** Şirketi kilitler ve getirir; etkin değilse (isteğe bağlı) hata verir. */
  async lockCompany(tx: Tx, id: string, opts: { active?: boolean } = { active: true }) {
    await this.lockCompanies(tx, id)
    const c = await tx.company.findUnique({ where: { id } })
    if (!c) throw Errors.notFound('Şirket bulunamadı.')
    if (opts.active && c.status !== 'ACTIVE') throw Errors.conflict('COMPANY_DISSOLVED', 'Bu şirket kapanmış.')
    return c
  }

  async requireCompany(db: Db, id: string) {
    const c = await db.company.findUnique({ where: { id } })
    if (!c) throw Errors.notFound('Şirket bulunamadı.')
    return c
  }

  async role(db: Db, companyId: string, playerId: string): Promise<CompanyOfficerRole | null> {
    const o = await db.companyOfficer.findUnique({ where: { companyId_playerId: { companyId, playerId } }, select: { role: true } })
    return o?.role ?? null
  }

  async canManage(db: Db, companyId: string, playerId: string) {
    return (await db.companyOfficer.count({ where: { companyId, playerId, company: { status: 'ACTIVE' } } })) > 0
  }

  async requireManage(db: Db, companyId: string, playerId: string) {
    if (!(await this.canManage(db, companyId, playerId))) throw Errors.forbidden('Bu şirket adına işlem yapma yetkiniz yok (genel müdür ya da yönetici olmalısınız).')
  }

  async requireCeo(db: Db, companyId: string, playerId: string) {
    if ((await this.role(db, companyId, playerId)) !== 'CEO') throw Errors.forbidden('Bu işlemi yalnızca şirketin genel müdürü yapabilir.')
  }

  async shares(db: Db, companyId: string, holderId: string) {
    return (await db.shareHolding.findUnique({ where: { companyId_holderId: { companyId, holderId } }, select: { shares: true } }))?.shares ?? 0
  }

  /** Satış emrinde bekleyen (devredilemeyen) hisseler */
  async listed(db: Db, companyId: string, holderId: string) {
    const r = await db.shareOrder.aggregate({ where: { companyId, sellerId: holderId, status: 'OPEN' }, _sum: { shares: true } })
    return r._sum.shares ?? 0
  }

  /** Ortak ya da yönetici mi? (kasa, rapor ve döküm görünürlüğü) */
  async isInsider(db: Db, companyId: string, playerId: string) {
    if ((await this.shares(db, companyId, playerId)) > 0) return true
    return (await this.role(db, companyId, playerId)) !== null
  }

  async requireInsider(db: Db, companyId: string, playerId: string) {
    if (!(await this.isInsider(db, companyId, playerId))) throw Errors.forbidden('Bu bilgiyi yalnızca şirketin ortakları ve yöneticileri görebilir.')
  }

  async companyAccount(db: Db, companyId: string) {
    const a = await db.account.findUnique({ where: { companyId_kind: { companyId, kind: 'MAIN' } } })
    if (!a) throw new Error('Şirket hesabı bulunamadı')
    return a
  }

  async playerAccount(db: Db, playerId: string) {
    const a = await db.account.findUnique({ where: { playerId_kind: { playerId, kind: 'MAIN' } } })
    if (!a) throw Errors.notFound('Banka hesabı bulunamadı.')
    return a
  }

  async partyAccountId(db: Db, p: Party) {
    return (p.type === 'PLAYER' ? await this.playerAccount(db, p.id) : await this.companyAccount(db, p.id)).id
  }

  /** Bakiye kilitlenerek okunur: denetim ile ödeme arasında başka bir işlem bakiyeyi değiştiremez. */
  async lockedBalance(tx: Tx, accountId: string) {
    const [row] = await tx.$queryRaw<Array<{ balance: bigint }>>`SELECT balance FROM accounts WHERE id = ${accountId}::uuid FOR UPDATE`
    return row!.balance
  }

  async canActFor(db: Db, actorId: string, p: Party) {
    return p.type === 'PLAYER' ? p.id === actorId : this.canManage(db, p.id, actorId)
  }

  async partyRef(db: Db, p: Party): Promise<TradePartyDto> {
    if (p.type === 'PLAYER') {
      const pl = await db.playerProfile.findUnique({ where: { id: p.id }, select: { username: true } })
      return { type: 'PLAYER', id: p.id, name: pl?.username ?? 'Oyuncu' }
    }
    const c = await db.company.findUnique({ where: { id: p.id }, select: { name: true } })
    return { type: 'COMPANY', id: p.id, name: c?.name ?? 'Şirket' }
  }

  /** Oyuncu adı ya da (etkin) şirket adından taraf bulur. */
  async resolveParty(db: Db, type: PartyType, ref: string): Promise<Party> {
    if (type === 'PLAYER') {
      const p = await db.playerProfile.findUnique({ where: { usernameKey: usernameKey(ref) }, select: { id: true } })
      if (!p) throw Errors.notFound('Bu adla bir oyuncu bulunamadı.')
      return { type, id: p.id }
    }
    const c = await db.company.findFirst({ where: { nameKey: companyNameKey(ref), status: 'ACTIVE' }, select: { id: true } })
    if (!c) throw Errors.notFound('Bu adla etkin bir şirket bulunamadı.')
    return { type, id: c.id }
  }

  async playerByName(db: Db, username: string) {
    const p = await db.playerProfile.findUnique({ where: { usernameKey: usernameKey(username) } })
    if (!p) throw Errors.notFound('Bu adla bir oyuncu bulunamadı.')
    return p
  }

  // ---------------------------------------------------------------------------
  // Bildirim ve tarih
  // ---------------------------------------------------------------------------

  async notifyPlayer(tx: Tx, playerId: string, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }) {
    const p = await tx.playerProfile.findUnique({ where: { id: playerId }, select: { userId: true } })
    if (p) await this.notifications.notify({ userId: p.userId, ...n }, tx)
  }

  async notifyOfficers(tx: Tx, companyId: string, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }, exceptPlayerId?: string) {
    const officers = await tx.companyOfficer.findMany({ where: { companyId, ...(exceptPlayerId ? { playerId: { not: exceptPlayerId } } : {}) }, select: { playerId: true } })
    for (const o of officers) await this.notifyPlayer(tx, o.playerId, n)
  }

  async notifyShareholders(tx: Tx, companyId: string, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }, exceptPlayerId?: string) {
    const holders = await tx.shareHolding.findMany({ where: { companyId, ...(exceptPlayerId ? { holderId: { not: exceptPlayerId } } : {}) }, select: { holderId: true } })
    for (const h of holders) await this.notifyPlayer(tx, h.holderId, n)
  }

  async notifyParty(tx: Tx, p: Party, n: { kind: string; title: string; body: string; data?: Record<string, unknown> }, exceptPlayerId?: string) {
    if (p.type === 'PLAYER') {
      if (p.id !== exceptPlayerId) await this.notifyPlayer(tx, p.id, n)
    } else await this.notifyOfficers(tx, p.id, n, exceptPlayerId)
  }

  async record(tx: Tx, input: { kind: string; title: string; body: string; actorProfileId?: string | null; importance?: 1 | 2 | 3; data?: Record<string, unknown> }) {
    const season = await this.seasons.current()
    await this.world.record({ ...input, seasonId: season.id, isPublic: true }, tx)
  }

  /** İtibar değişimi: şirket 0–100 aralığında, oyuncu sınırsız. */
  async adjustReputation(tx: Tx, p: Party, delta: number) {
    if (p.type === 'COMPANY') await tx.$executeRaw`UPDATE companies SET reputation = GREATEST(0, LEAST(100, reputation + ${delta}::int)) WHERE id = ${p.id}::uuid`
    else await tx.playerProfile.update({ where: { id: p.id }, data: { reputation: { increment: delta } } })
  }

  // ---------------------------------------------------------------------------
  // Hisseler
  // ---------------------------------------------------------------------------

  /**
   * Hisse aktarımı (şirket kilidi altında çağrılmalı). Toplam değişmez; veritabanı işlem sonunda toplamı denetler.
   * Kontrol (yarıdan fazla hisse) el değiştirirse dünya gündemine yazılır.
   */
  async moveShares(tx: Tx, company: Company, fromId: string, toId: string, n: number) {
    const from = await this.shares(tx, company.id, fromId)
    const listed = await this.listed(tx, company.id, fromId)
    if (n <= 0 || from - listed < n) throw Errors.unprocessable('INSUFFICIENT_SHARES', `Devredilebilir hisseniz yetersiz (sahip: ${from}, satışta: ${listed}).`)
    const controllerBefore = await this.controller(tx, company)
    if (from === n) await tx.shareHolding.delete({ where: { companyId_holderId: { companyId: company.id, holderId: fromId } } })
    else await tx.shareHolding.update({ where: { companyId_holderId: { companyId: company.id, holderId: fromId } }, data: { shares: { decrement: n } } })
    await tx.shareHolding.upsert({
      where: { companyId_holderId: { companyId: company.id, holderId: toId } },
      create: { companyId: company.id, holderId: toId, shares: n },
      update: { shares: { increment: n } },
    })
    const controllerAfter = await this.controller(tx, company)
    if (controllerAfter && controllerAfter !== controllerBefore) {
      const p = await tx.playerProfile.findUnique({ where: { id: controllerAfter }, select: { username: true } })
      await this.record(tx, {
        kind: 'company.control',
        title: `${company.name} şirketinin kontrolü ${p?.username ?? 'bir oyuncuya'} geçti`,
        body: `${p?.username ?? 'Oyuncu'} artık hisselerin yarısından fazlasına sahip.`,
        actorProfileId: controllerAfter,
        importance: 2,
      })
    }
  }

  /** Hisselerin yarısından fazlasına sahip ortak (yoksa null) */
  async controller(db: Db, company: Pick<Company, 'id' | 'totalShares'>) {
    const top = await db.shareHolding.findFirst({ where: { companyId: company.id }, orderBy: { shares: 'desc' } })
    return top && top.shares * 2 > company.totalShares ? top.holderId : null
  }

  // ---------------------------------------------------------------------------
  // Özet bilgiler
  // ---------------------------------------------------------------------------

  async employees(db: Db, companyId: string) {
    return db.employmentContract.count({ where: { employerCompanyId: companyId, status: 'ACTIVE' } })
  }

  /** Son 24 saatteki satış adedi (kapasite hesabı) */
  async soldLast24h(db: Db, companyId: string) {
    const r = await db.sale.aggregate({ where: { sellerId: companyId, createdAt: { gt: new Date(Date.now() - 86_400_000) } }, _sum: { quantity: true } })
    return r._sum.quantity ?? 0
  }

  async capacity(db: Db, companyId: string) {
    const [employees, usedToday, activeContracts] = await Promise.all([
      this.employees(db, companyId),
      this.soldLast24h(db, companyId),
      db.tradeContract.count({ where: { payeeCompanyId: companyId, status: 'ACTIVE' } }),
    ])
    return { employees, daily: dailyCapacity(employees), usedToday, contracts: contractCapacity(employees), activeContracts }
  }

  async lastPrice(db: Db, companyId: string) {
    const t = await db.shareTrade.findFirst({ where: { companyId, pricePerShare: { gt: 0 } }, orderBy: { createdAt: 'desc' }, select: { pricePerShare: true } })
    return t?.pricePerShare ?? null
  }

  async briefs(rows: Company[]): Promise<CompanyBriefDto[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id)
    const [ceos, staff, prices] = await Promise.all([
      this.prisma.companyOfficer.findMany({ where: { companyId: { in: ids }, role: 'CEO' }, include: { player: { select: { id: true, username: true, avatar: true } } } }),
      this.prisma.employmentContract.groupBy({ by: ['employerCompanyId'], where: { employerCompanyId: { in: ids }, status: 'ACTIVE' }, _count: true }),
      this.prisma.$queryRaw<Array<{ company_id: string; price: bigint }>>`
        SELECT DISTINCT ON (company_id) company_id::text, price_per_share AS price FROM share_trades
        WHERE company_id = ANY(${ids}::uuid[]) AND price_per_share > 0 ORDER BY company_id, created_at DESC`,
    ])
    return rows.map((c) => {
      const price = prices.find((p) => p.company_id === c.id)?.price ?? null
      return {
        id: c.id,
        name: c.name,
        sector: c.sector,
        status: c.status,
        reputation: c.reputation,
        ceo: ceos.find((o) => o.companyId === c.id)?.player ?? null,
        employees: staff.find((s) => s.employerCompanyId === c.id)?._count ?? 0,
        lastPrice: price?.toString() ?? null,
        marketCap: price !== null && c.status === 'ACTIVE' ? (price * BigInt(c.totalShares)).toString() : null,
        createdAt: c.createdAt.toISOString(),
      }
    })
  }

  async brief(c: Company) {
    return (await this.briefs([c]))[0]!
  }
}
