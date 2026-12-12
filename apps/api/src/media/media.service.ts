import { Injectable } from '@nestjs/common'
import {
  ARTICLE_PAGE_SIZE,
  HIDDEN_ARTICLE_REPUTATION_PENALTY,
  MAX_MEDIA_STAFF,
  MAX_OUTLETS_OWNED,
  MEDIA_FOUNDING_FEE,
  MEDIA_ROLE_INFO,
  MEDIA_TYPE_INFO,
  SUBSCRIPTION_DAYS,
  formatAkce,
  influenceScore,
  taxOf,
  detectPersonalData,
  type AdDto,
  type AdInput,
  type ArticleBriefDto,
  type ArticleCategory,
  type ArticleDto,
  type ArticleInput,
  type FoundOutletInput,
  type MediaStaffRole,
  type MediaType,
  type MyMediaDto,
  type OutletBriefDto,
  type OutletDto,
  type Reaction,
  type UpdateOutletInput,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { LedgerService, type LedgerLine } from '../economy/ledger.service.js'
import { TaxService } from '../economy/tax.service.js'
import { PlayersService } from '../players/players.service.js'
import { CompanyCoreService, companyNameKey } from '../companies/company-core.service.js'
import type { Article, MediaOutlet } from '../generated/prisma/client.js'

type Db = Tx | PrismaService
const playerSel = { select: { id: true, username: true, avatar: true } } as const
const conflict = Errors.conflict
const DAY = 86_400_000

export function mergeLines(lines: LedgerLine[]): LedgerLine[] {
  const m = new Map<string, bigint>()
  for (const l of lines) m.set(l.accountId, (m.get(l.accountId) ?? 0n) + l.amount)
  return [...m.entries()].filter(([, a]) => a !== 0n).map(([accountId, amount]) => ({ accountId, amount }))
}

/** Kişisel veri içeren metni reddeder (gerçek kişileri korumak için). */
export function assertNoPersonalData(...texts: string[]) {
  for (const t of texts) {
    const found = detectPersonalData(t)
    if (found) throw Errors.unprocessable('PERSONAL_DATA', `Metin bir ${found} içeriyor. Gerçek kişilere ait kişisel veriler yayımlanamaz.`)
  }
}

type ViewerRole = MediaStaffRole | 'OWNER' | null

/**
 * MEDYA — yayın kuruluşları, kadro, haber akışı (taslak → editör onayı → yayın), manşet, okunma, tepki, yorum,
 * abonelik, reklam ve kuruluş kasası. Para yalnızca defter üzerinden hareket eder.
 * Kilit sırası: oyuncu kilitleri → kuruluş kilidi → satırlar.
 */
@Injectable()
export class MediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly core: CompanyCoreService,
    private readonly ledger: LedgerService,
    private readonly tax: TaxService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Yardımcılar
  // ---------------------------------------------------------------------------

  private async lockOutlet(tx: Tx, id: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${'hanedan:media:' + id}))`
    const o = await tx.mediaOutlet.findUnique({ where: { id } })
    if (!o) throw Errors.notFound('Yayın kuruluşu bulunamadı.')
    if (o.status !== 'ACTIVE') throw conflict('OUTLET_CLOSED', 'Bu yayın kuruluşu kapanmış.')
    return o
  }

  async outletAccount(db: Db, outletId: string) {
    const a = await db.account.findUnique({ where: { mediaOutletId_kind: { mediaOutletId: outletId, kind: 'MAIN' } } })
    if (!a) throw new Error('Kuruluş hesabı bulunamadı')
    return a
  }

  async roleOf(db: Db, outlet: Pick<MediaOutlet, 'id' | 'ownerId'>, playerId: string): Promise<ViewerRole> {
    if (outlet.ownerId === playerId) return 'OWNER'
    const s = await db.mediaStaff.findUnique({ where: { outletId_playerId: { outletId: outlet.id, playerId } } })
    return s?.status === 'ACTIVE' ? s.role : null
  }

  private canPublish(role: ViewerRole) {
    return role === 'OWNER' || role === 'EDITOR'
  }

  private async requireOutlet(db: Db, id: string) {
    const o = await db.mediaOutlet.findUnique({ where: { id } })
    if (!o) throw Errors.notFound('Yayın kuruluşu bulunamadı.')
    return o
  }

  private async requireOwner(db: Db, outletId: string, playerId: string) {
    const o = await this.requireOutlet(db, outletId)
    if (o.ownerId !== playerId) throw Errors.forbidden('Bu işlemi yalnızca kuruluşun sahibi yapabilir.')
    return o
  }

  /** Okurun ücretli aboneliği sürüyor mu? */
  private async paidSubscriber(db: Db, outletId: string, playerId: string) {
    const s = await db.mediaSubscription.findUnique({ where: { outletId_playerId: { outletId, playerId } } })
    return !!s?.endsAt && s.endsAt > new Date()
  }

  private async briefs(rows: MediaOutlet[]): Promise<OutletBriefDto[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id)
    const now = new Date()
    const [owners, subs, arts, reads] = await Promise.all([
      this.prisma.playerProfile.findMany({ where: { id: { in: rows.map((r) => r.ownerId) } }, ...playerSel }),
      this.prisma.mediaSubscription.groupBy({ by: ['outletId'], where: { outletId: { in: ids }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, _count: true }),
      this.prisma.article.groupBy({ by: ['outletId'], where: { outletId: { in: ids }, status: 'PUBLISHED' }, _count: true }),
      this.reads30d(ids),
    ])
    return rows.map((o) => {
      const subscribers = subs.find((s) => s.outletId === o.id)?._count ?? 0
      return {
        id: o.id,
        name: o.name,
        type: o.type,
        status: o.status,
        reputation: o.reputation,
        owner: owners.find((p) => p.id === o.ownerId)!,
        subscribers,
        articles: arts.find((a) => a.outletId === o.id)?._count ?? 0,
        influence: influenceScore(o.reputation, subscribers, reads.get(o.id) ?? 0),
        subscriptionPrice: o.subscriptionPrice.toString(),
        createdAt: o.createdAt.toISOString(),
      }
    })
  }

  private async reads30d(outletIds: string[]) {
    const m = new Map<string, number>()
    if (!outletIds.length) return m
    const rows = await this.prisma.$queryRaw<Array<{ outlet_id: string; n: bigint }>>`
      SELECT a.outlet_id, COUNT(*)::bigint AS n FROM article_reads r JOIN articles a ON a.id = r.article_id
      WHERE a.outlet_id = ANY(${outletIds}::uuid[]) AND r.created_at > now() - interval '30 days' GROUP BY a.outlet_id`
    for (const r of rows) m.set(r.outlet_id, Number(r.n))
    return m
  }

  private async articleBriefs(rows: Array<Article & { outlet: Pick<MediaOutlet, 'id' | 'name' | 'type'>; author: { id: string; username: string; avatar: number } }>): Promise<ArticleBriefDto[]> {
    if (!rows.length) return []
    const ids = rows.map((r) => r.id)
    const [reacts, comments] = await Promise.all([
      this.prisma.articleReaction.groupBy({ by: ['articleId', 'kind'], where: { articleId: { in: ids } }, _count: true }),
      this.prisma.articleComment.groupBy({ by: ['articleId'], where: { articleId: { in: ids }, hiddenAt: null }, _count: true }),
    ])
    return rows.map((a) => {
      const reactions = { LIKE: 0, DISLIKE: 0, WOW: 0, ANGRY: 0 } as Record<Reaction, number>
      for (const r of reacts) if (r.articleId === a.id) reactions[r.kind] = r._count
      return {
        id: a.id,
        outlet: { id: a.outlet.id, name: a.outlet.name, type: a.outlet.type },
        author: a.author,
        title: a.title,
        summary: a.summary,
        category: a.category,
        status: a.status,
        subscribersOnly: a.subscribersOnly,
        headline: a.headline,
        reads: a.reads,
        reactions,
        comments: comments.find((c) => c.articleId === a.id)?._count ?? 0,
        publishedAt: a.publishedAt?.toISOString() ?? null,
        createdAt: a.createdAt.toISOString(),
      }
    })
  }

  private articleInclude = { outlet: { select: { id: true, name: true, type: true } }, author: playerSel } as const

  async activeAds(db: Db, outletId: string): Promise<AdDto[]> {
    const rows = await db.advertisement.findMany({
      where: { outletId, endsAt: { gt: new Date() } },
      orderBy: { startsAt: 'desc' },
      take: 5,
      include: { buyerPlayer: { select: { username: true } }, buyerCompany: { select: { name: true } } },
    })
    return rows.map((a) => ({
      id: a.id,
      text: a.text,
      buyer: a.buyerType === 'PLAYER' ? { type: 'PLAYER', id: a.buyerPlayerId!, name: a.buyerPlayer!.username } : { type: 'COMPANY', id: a.buyerCompanyId!, name: a.buyerCompany!.name },
      amount: a.amount.toString(),
      startsAt: a.startsAt.toISOString(),
      endsAt: a.endsAt.toISOString(),
    }))
  }

  // ---------------------------------------------------------------------------
  // Kuruluşlar
  // ---------------------------------------------------------------------------

  async list(q: { q?: string; type?: MediaType; limit: number }) {
    const rows = await this.prisma.mediaOutlet.findMany({
      where: { status: 'ACTIVE', ...(q.type ? { type: q.type } : {}), ...(q.q ? { nameKey: { contains: companyNameKey(q.q) } } : {}) },
      orderBy: [{ reputation: 'desc' }, { createdAt: 'asc' }],
      take: 200,
    })
    // Sıralama: etki puanı (itibar, abone, okunma) — kuruluşlar arası rekabet
    return (await this.briefs(rows)).sort((a, b) => b.influence - a.influence).slice(0, q.limit)
  }

  async found(userId: string, input: Required<FoundOutletInput>, client: ClientInfo): Promise<OutletDto> {
    const actor = await this.players.requireProfile(userId)
    const key = `media-found:${actor.id}:${input.idempotencyKey}`
    const id = await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, actor.id)
      const prior = await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key }, include: { entries: { include: { account: true } } } })
      if (prior) return prior.entries.find((e) => e.account.mediaOutletId)!.account.mediaOutletId!
      const owned = await tx.mediaOutlet.count({ where: { ownerId: actor.id, status: 'ACTIVE' } })
      if (owned >= MAX_OUTLETS_OWNED) throw conflict('TOO_MANY_OUTLETS', `Aynı anda en fazla ${MAX_OUTLETS_OWNED} yayın kuruluşunun sahibi olabilirsiniz.`)
      const nameKey = companyNameKey(input.name)
      if (await tx.mediaOutlet.count({ where: { nameKey, status: 'ACTIVE' } })) throw conflict('NAME_TAKEN', 'Bu adla etkin bir yayın kuruluşu zaten var.')
      assertNoPersonalData(input.description)
      const main = await this.core.playerAccount(tx, actor.id)
      const cost = BigInt(MEDIA_FOUNDING_FEE + input.capital)
      if ((await this.core.lockedBalance(tx, main.id)) < cost) {
        throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Kuruluş için ${formatAkce(cost)} gerekir (harç ${formatAkce(MEDIA_FOUNDING_FEE)} + sermaye ${formatAkce(input.capital)}).`)
      }
      let o: MediaOutlet
      try {
        o = await tx.mediaOutlet.create({ data: { name: input.name, nameKey, type: input.type, description: input.description, ownerId: actor.id } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('NAME_TAKEN', 'Bu adla etkin bir yayın kuruluşu zaten var.')
        throw e
      }
      const account = await tx.account.create({ data: { ownerType: 'MEDIA', mediaOutletId: o.id, name: o.name } })
      await this.ledger.post(tx, {
        type: 'MEDIA_FOUNDING',
        idempotencyKey: key,
        description: `${o.name} kuruluşu: sermaye ${formatAkce(input.capital)}, harç ${formatAkce(MEDIA_FOUNDING_FEE)}`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -cost },
          { accountId: account.id, amount: BigInt(input.capital) },
          { accountId: await this.tax.treasuryAccountId(tx), amount: BigInt(MEDIA_FOUNDING_FEE) },
        ],
      })
      await this.core.record(tx, {
        kind: 'media.founded',
        title: `${o.name} yayın hayatına başladı`,
        body: `${actor.username} yeni bir ${MEDIA_TYPE_INFO[o.type].name.toLocaleLowerCase('tr-TR')} kurdu.`,
        actorProfileId: actor.id,
      })
      await this.audit.write({ actorUserId: userId, action: 'media.found', targetType: 'media_outlet', targetId: o.id, client, meta: { capital: input.capital, type: o.type } }, tx)
      return o.id
    })
    return this.detail(userId, id)
  }

  async detail(userId: string, id: string): Promise<OutletDto> {
    const me = await this.players.requireProfile(userId)
    const o = await this.requireOutlet(this.prisma, id)
    const [brief] = await this.briefs([o])
    const role = await this.roleOf(this.prisma, o, me.id)
    const [staffRows, sub, invite, headline, ads, reads, pending, account] = await Promise.all([
      this.prisma.mediaStaff.findMany({ where: { outletId: id }, include: { player: playerSel }, orderBy: [{ status: 'asc' }, { createdAt: 'asc' }] }),
      this.prisma.mediaSubscription.findUnique({ where: { outletId_playerId: { outletId: id, playerId: me.id } } }),
      this.prisma.mediaStaff.findFirst({ where: { outletId: id, playerId: me.id, status: 'INVITED' } }),
      this.prisma.article.findFirst({ where: { outletId: id, headline: true, status: 'PUBLISHED' }, include: this.articleInclude }),
      this.activeAds(this.prisma, id),
      this.reads30d([id]),
      this.canPublish(role) ? this.prisma.article.count({ where: { outletId: id, status: 'SUBMITTED' } }) : Promise.resolve(null),
      this.outletAccount(this.prisma, id),
    ])
    const counts = await this.prisma.article.groupBy({ by: ['authorId'], where: { outletId: id, status: 'PUBLISHED' }, _count: true })
    const subActive = !!sub && (sub.endsAt === null || sub.endsAt > new Date())
    return {
      ...brief!,
      description: o.description,
      adPricePerDay: o.adPricePerDay.toString(),
      staff: staffRows
        .filter((s) => s.status === 'ACTIVE' || role === 'OWNER' || s.playerId === me.id)
        .map((s) => ({ player: s.player, role: s.role, status: s.status, articles: counts.find((c) => c.authorId === s.playerId)?._count ?? 0, joinedAt: s.joinedAt?.toISOString() ?? null })),
      headline: headline ? (await this.articleBriefs([headline]))[0]! : null,
      ads,
      reads30d: reads.get(id) ?? 0,
      treasury: this.canPublish(role) ? { number: account.number, balance: account.balance.toString() } : null,
      viewer: {
        role,
        invited: invite?.role ?? null,
        subscribed: subActive,
        subscriptionEndsAt: subActive ? (sub!.endsAt?.toISOString() ?? null) : null,
        canWrite: role !== null && o.status === 'ACTIVE',
        canPublish: this.canPublish(role) && o.status === 'ACTIVE',
        isOwner: role === 'OWNER',
      },
      pendingCount: pending,
    }
  }

  async mine(userId: string): Promise<MyMediaDto> {
    const me = await this.players.requireProfile(userId)
    const now = new Date()
    const [owned, staff, subs, drafts] = await Promise.all([
      this.prisma.mediaOutlet.findMany({ where: { ownerId: me.id, status: 'ACTIVE' }, orderBy: { createdAt: 'asc' } }),
      this.prisma.mediaStaff.findMany({ where: { playerId: me.id, outlet: { status: 'ACTIVE' } }, include: { outlet: true } }),
      this.prisma.mediaSubscription.findMany({ where: { playerId: me.id, outlet: { status: 'ACTIVE' }, OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, include: { outlet: true } }),
      this.prisma.article.findMany({ where: { authorId: me.id, status: { in: ['DRAFT', 'SUBMITTED', 'REJECTED', 'HIDDEN'] } }, include: this.articleInclude, orderBy: { updatedAt: 'desc' }, take: 20 }),
    ])
    const active = staff.filter((s) => s.status === 'ACTIVE')
    const invites = staff.filter((s) => s.status === 'INVITED')
    const [ob, sb, ib, subb] = await Promise.all([this.briefs(owned), this.briefs(active.map((s) => s.outlet)), this.briefs(invites.map((s) => s.outlet)), this.briefs(subs.map((s) => s.outlet))])
    return {
      owned: ob,
      staff: sb.map((b, i) => ({ ...b, role: active[i]!.role })),
      invites: ib.map((b, i) => ({ outlet: b, role: invites[i]!.role })),
      subscriptions: subb.map((b, i) => ({ outlet: b, endsAt: subs[i]!.endsAt?.toISOString() ?? null })),
      drafts: await this.articleBriefs(drafts),
    }
  }

  async update(userId: string, id: string, input: UpdateOutletInput, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOutlet(tx, id)
      if (o.ownerId !== me.id) throw Errors.forbidden('Bu işlemi yalnızca kuruluşun sahibi yapabilir.')
      if (input.description !== undefined) assertNoPersonalData(input.description)
      await tx.mediaOutlet.update({
        where: { id },
        data: {
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.subscriptionPrice !== undefined ? { subscriptionPrice: BigInt(input.subscriptionPrice) } : {}),
          ...(input.adPricePerDay !== undefined ? { adPricePerDay: BigInt(input.adPricePerDay) } : {}),
        },
      })
      await this.audit.write({ actorUserId: userId, action: 'media.update', targetType: 'media_outlet', targetId: id, client, meta: input as Record<string, unknown> }, tx)
    })
    return this.detail(userId, id)
  }

  async deposit(userId: string, id: string, input: { amount: number; idempotencyKey: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const key = `media-deposit:${me.id}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const o = await this.lockOutlet(tx, id)
      if (o.ownerId !== me.id) throw Errors.forbidden('Kuruluş kasasına yalnızca sahibi para koyabilir.')
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const main = await this.core.playerAccount(tx, me.id)
      if ((await this.core.lockedBalance(tx, main.id)) < BigInt(input.amount)) throw Errors.unprocessable('INSUFFICIENT_FUNDS', 'Bakiyeniz yetersiz.')
      const acc = await this.outletAccount(tx, id)
      await this.ledger.post(tx, {
        type: 'MEDIA_DEPOSIT',
        idempotencyKey: key,
        description: `${o.name} kasasına para`,
        initiatedByUserId: userId,
        lines: [
          { accountId: main.id, amount: -BigInt(input.amount) },
          { accountId: acc.id, amount: BigInt(input.amount) },
        ],
      })
      await this.audit.write({ actorUserId: userId, action: 'media.deposit', targetType: 'media_outlet', targetId: id, client, meta: { amount: input.amount } }, tx)
    })
    return this.detail(userId, id)
  }

  /** Kasadan sahip veya kadrodaki birine ödeme (telif/maaş). Gelir vergisi kesilir. */
  async payout(userId: string, id: string, input: { to: string; amount: number; idempotencyKey: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const target = await this.core.playerByName(this.prisma, input.to)
    const key = `media-payout:${id}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id, target.id)
      const o = await this.lockOutlet(tx, id)
      if (o.ownerId !== me.id) throw Errors.forbidden('Kasadan ödemeyi yalnızca kuruluşun sahibi yapabilir.')
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const role = await this.roleOf(tx, o, target.id)
      if (!role) throw Errors.unprocessable('NOT_STAFF', 'Ödeme yalnızca kuruluşun sahibine ya da etkin kadrosuna yapılabilir.')
      const acc = await this.outletAccount(tx, id)
      const gross = BigInt(input.amount)
      if ((await this.core.lockedBalance(tx, acc.id)) < gross) throw Errors.unprocessable('INSUFFICIENT_FUNDS', 'Kuruluş kasası yetersiz.')
      const to = await this.core.playerAccount(tx, target.id)
      const { lines, tax, net } = await this.tax.incomeLines(tx, acc.id, to.id, gross)
      await this.ledger.post(tx, { type: 'MEDIA_PAYOUT', idempotencyKey: key, description: `${o.name} ödemesi: ${target.username} (${MEDIA_ROLE_INFO[role]})`, initiatedByUserId: userId, lines })
      if (target.id !== me.id) {
        await this.core.notifyPlayer(tx, target.id, { kind: 'media.payout', title: `${o.name} size ${formatAkce(net)} ödedi`, body: `Brüt ${formatAkce(gross)}, gelir vergisi ${formatAkce(tax)}.`, data: { outletId: id } })
      }
      await this.audit.write({ actorUserId: userId, action: 'media.payout', targetType: 'media_outlet', targetId: id, client, meta: { to: target.id, amount: input.amount } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Kadro
  // ---------------------------------------------------------------------------

  async invite(userId: string, id: string, input: { username: string; role: MediaStaffRole }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const target = await this.core.playerByName(this.prisma, input.username)
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOutlet(tx, id)
      if (o.ownerId !== me.id) throw Errors.forbidden('Kadroya yalnızca kuruluşun sahibi davet gönderebilir.')
      if (target.id === me.id) throw Errors.badRequest('SELF', 'Kendinizi davet edemezsiniz.')
      if ((await tx.mediaStaff.count({ where: { outletId: id } })) >= MAX_MEDIA_STAFF) throw conflict('STAFF_FULL', `Kadro en fazla ${MAX_MEDIA_STAFF} kişi olabilir (davetler dahil).`)
      try {
        await tx.mediaStaff.create({ data: { outletId: id, playerId: target.id, role: input.role, invitedById: me.id } })
      } catch (e) {
        if (isUniqueViolation(e)) throw conflict('ALREADY_STAFF', 'Bu oyuncu zaten kadroda ya da davet edilmiş.')
        throw e
      }
      await this.core.notifyPlayer(tx, target.id, {
        kind: 'media.invite',
        title: `${o.name} sizi ${MEDIA_ROLE_INFO[input.role].toLocaleLowerCase('tr-TR')} olarak davet etti`,
        body: 'Daveti kuruluş sayfasından kabul edebilir ya da reddedebilirsiniz.',
        data: { outletId: id },
      })
      await this.audit.write({ actorUserId: userId, action: 'media.invite', targetType: 'media_outlet', targetId: id, client, meta: { player: target.id, role: input.role } }, tx)
    })
    return this.detail(userId, id)
  }

  async respondInvite(userId: string, id: string, accept: boolean, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOutlet(tx, id)
      const s = await tx.mediaStaff.findUnique({ where: { outletId_playerId: { outletId: id, playerId: me.id } } })
      if (!s || s.status !== 'INVITED') throw Errors.notFound('Bekleyen bir davetiniz yok.')
      if (accept) await tx.mediaStaff.update({ where: { id: s.id }, data: { status: 'ACTIVE', joinedAt: new Date() } })
      else await tx.mediaStaff.delete({ where: { id: s.id } })
      await this.core.notifyPlayer(tx, o.ownerId, {
        kind: 'media.invite_answer',
        title: `${me.username} kadro davetini ${accept ? 'kabul etti' : 'reddetti'}`,
        body: `${o.name} · ${MEDIA_ROLE_INFO[s.role]}`,
        data: { outletId: id },
      })
      await this.audit.write({ actorUserId: userId, action: accept ? 'media.invite_accept' : 'media.invite_decline', targetType: 'media_outlet', targetId: id, client }, tx)
    })
    return this.detail(userId, id)
  }

  async setStaffRole(userId: string, id: string, playerId: string, role: MediaStaffRole, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOutlet(tx, id)
      if (o.ownerId !== me.id) throw Errors.forbidden('Görevleri yalnızca kuruluşun sahibi değiştirebilir.')
      const r = await tx.mediaStaff.updateMany({ where: { outletId: id, playerId }, data: { role } })
      if (!r.count) throw Errors.notFound('Bu oyuncu kadroda değil.')
      await this.core.notifyPlayer(tx, playerId, { kind: 'media.role', title: `${o.name}: yeni göreviniz ${MEDIA_ROLE_INFO[role]}`, body: '', data: { outletId: id } })
      await this.audit.write({ actorUserId: userId, action: 'media.role', targetType: 'media_outlet', targetId: id, client, meta: { player: playerId, role } }, tx)
    })
    return this.detail(userId, id)
  }

  /** Sahip kadrodan çıkarır ya da oyuncu kendisi ayrılır. */
  async removeStaff(userId: string, id: string, playerId: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOutlet(tx, id)
      if (o.ownerId !== me.id && playerId !== me.id) throw Errors.forbidden('Kadrodan yalnızca sahip çıkarabilir.')
      const r = await tx.mediaStaff.deleteMany({ where: { outletId: id, playerId } })
      if (!r.count) throw Errors.notFound('Bu oyuncu kadroda değil.')
      // Ayrılanın onay bekleyen haberleri taslağa döner
      await tx.article.updateMany({ where: { outletId: id, authorId: playerId, status: 'SUBMITTED' }, data: { status: 'DRAFT' } })
      const other = playerId === me.id ? o.ownerId : playerId
      await this.core.notifyPlayer(tx, other, {
        kind: 'media.staff_left',
        title: playerId === me.id ? `${me.username} ${o.name} kadrosundan ayrıldı` : `${o.name} kadrosundan çıkarıldınız`,
        body: '',
        data: { outletId: id },
      })
      await this.audit.write({ actorUserId: userId, action: 'media.staff_remove', targetType: 'media_outlet', targetId: id, client, meta: { player: playerId } }, tx)
    })
    return { ok: true }
  }

  // ---------------------------------------------------------------------------
  // Haberler
  // ---------------------------------------------------------------------------

  async createArticle(userId: string, outletId: string, input: Required<ArticleInput>, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.title, input.summary, input.body)
    const id = await this.prisma.$transaction(async (tx) => {
      const o = await this.lockOutlet(tx, outletId)
      if (!(await this.roleOf(tx, o, me.id))) throw Errors.forbidden('Bu kuruluş adına yalnızca kadrosu haber yazabilir.')
      const a = await tx.article.create({ data: { outletId, authorId: me.id, ...input } })
      await this.audit.write({ actorUserId: userId, action: 'media.article_create', targetType: 'article', targetId: a.id, client }, tx)
      return a.id
    })
    return this.article(userId, id)
  }

  private async lockArticle(tx: Tx, id: string) {
    const a = await tx.article.findUnique({ where: { id } })
    if (!a) throw Errors.notFound('Haber bulunamadı.')
    const o = await this.lockOutlet(tx, a.outletId)
    const fresh = (await tx.article.findUnique({ where: { id } }))!
    return { a: fresh, o }
  }

  async updateArticle(userId: string, id: string, input: Required<ArticleInput>, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.title, input.summary, input.body)
    await this.prisma.$transaction(async (tx) => {
      const { a, o } = await this.lockArticle(tx, id)
      const role = await this.roleOf(tx, o, me.id)
      if (a.authorId !== me.id || !role) throw Errors.forbidden('Haberi yalnızca kadrodaki yazarı düzenleyebilir.')
      if (!['DRAFT', 'REJECTED'].includes(a.status)) throw conflict('NOT_EDITABLE', 'Yalnızca taslak ya da geri çevrilmiş haber düzenlenebilir.')
      await tx.article.update({ where: { id }, data: { ...input, status: 'DRAFT' } })
      await this.audit.write({ actorUserId: userId, action: 'media.article_update', targetType: 'article', targetId: id, client }, tx)
    })
    return this.article(userId, id)
  }

  async deleteDraft(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    const r = await this.prisma.article.deleteMany({ where: { id, authorId: me.id, status: { in: ['DRAFT', 'REJECTED'] } } })
    if (!r.count) throw Errors.notFound('Silinebilir bir taslak bulunamadı.')
    return { ok: true }
  }

  /** Yazar taslağı editör onayına gönderir. */
  async submit(userId: string, id: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const { a, o } = await this.lockArticle(tx, id)
      if (a.authorId !== me.id || !(await this.roleOf(tx, o, me.id))) throw Errors.forbidden('Haberi yalnızca kadrodaki yazarı gönderebilir.')
      if (!['DRAFT', 'REJECTED'].includes(a.status)) throw conflict('NOT_DRAFT', 'Yalnızca taslak gönderilebilir.')
      await tx.article.update({ where: { id }, data: { status: 'SUBMITTED', rejectNote: '' } })
      const editors = await tx.mediaStaff.findMany({ where: { outletId: o.id, role: 'EDITOR', status: 'ACTIVE', playerId: { not: me.id } }, select: { playerId: true } })
      for (const pid of new Set([o.ownerId, ...editors.map((e) => e.playerId)])) {
        if (pid !== me.id) await this.core.notifyPlayer(tx, pid, { kind: 'media.submitted', title: `Onay bekleyen haber: ${a.title}`, body: `${me.username} · ${o.name}`, data: { articleId: id } })
      }
      await this.audit.write({ actorUserId: userId, action: 'media.article_submit', targetType: 'article', targetId: id, client }, tx)
    })
    return this.article(userId, id)
  }

  /** Editör ya da sahip yayımlar (kendi taslağını doğrudan, başkasınınkini onay bekliyorsa). */
  async publish(userId: string, id: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const { a, o } = await this.lockArticle(tx, id)
      const role = await this.roleOf(tx, o, me.id)
      if (!this.canPublish(role)) throw Errors.forbidden('Haberi yalnızca editör ya da kuruluş sahibi yayımlayabilir.')
      const ok = a.status === 'SUBMITTED' || (a.authorId === me.id && ['DRAFT', 'REJECTED'].includes(a.status))
      if (!ok) throw conflict('NOT_PUBLISHABLE', a.status === 'PUBLISHED' ? 'Haber zaten yayında.' : 'Bu haber yayımlanamaz (önce yazarı onaya göndermeli).')
      assertNoPersonalData(a.title, a.summary, a.body)
      const now = new Date()
      await tx.article.update({ where: { id }, data: { status: 'PUBLISHED', publishedAt: now, publishedById: me.id, rejectNote: '' } })
      if (a.authorId !== me.id) await this.core.notifyPlayer(tx, a.authorId, { kind: 'media.published', title: `Haberiniz yayımlandı: ${a.title}`, body: o.name, data: { articleId: id } })
      // Abonelere/takipçilere bildirim
      const subs = await tx.mediaSubscription.findMany({ where: { outletId: o.id, OR: [{ endsAt: null }, { endsAt: { gt: now } }], playerId: { not: a.authorId } }, select: { playerId: true }, take: 500 })
      for (const s of subs) await this.core.notifyPlayer(tx, s.playerId, { kind: 'media.new_article', title: `${o.name}: ${a.title}`, body: a.summary || 'Yeni haber yayımlandı.', data: { articleId: id } })
      await this.audit.write({ actorUserId: userId, action: 'media.article_publish', targetType: 'article', targetId: id, client }, tx)
    })
    return this.article(userId, id)
  }

  async reject(userId: string, id: string, note: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const { a, o } = await this.lockArticle(tx, id)
      if (!this.canPublish(await this.roleOf(tx, o, me.id))) throw Errors.forbidden('Yalnızca editör ya da kuruluş sahibi geri çevirebilir.')
      if (a.status !== 'SUBMITTED') throw conflict('NOT_SUBMITTED', 'Yalnızca onay bekleyen haber geri çevrilebilir.')
      await tx.article.update({ where: { id }, data: { status: 'REJECTED', rejectNote: note } })
      await this.core.notifyPlayer(tx, a.authorId, { kind: 'media.rejected', title: `Haberiniz geri çevrildi: ${a.title}`, body: note || 'Editör not bırakmadı.', data: { articleId: id } })
      await this.audit.write({ actorUserId: userId, action: 'media.article_reject', targetType: 'article', targetId: id, client }, tx)
    })
    return this.article(userId, id)
  }

  async retract(userId: string, id: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const { a, o } = await this.lockArticle(tx, id)
      if (!this.canPublish(await this.roleOf(tx, o, me.id))) throw Errors.forbidden('Yalnızca editör ya da kuruluş sahibi yayından kaldırabilir.')
      if (a.status !== 'PUBLISHED') throw conflict('NOT_PUBLISHED', 'Haber yayında değil.')
      await tx.article.update({ where: { id }, data: { status: 'RETRACTED', headline: false } })
      await this.audit.write({ actorUserId: userId, action: 'media.article_retract', targetType: 'article', targetId: id, client }, tx)
    })
    return this.article(userId, id)
  }

  /** Manşet: kuruluş başına tek haber; yenisi seçilince eskisi manşetten iner. */
  async setHeadline(userId: string, id: string, on: boolean, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.$transaction(async (tx) => {
      const { a, o } = await this.lockArticle(tx, id)
      if (!this.canPublish(await this.roleOf(tx, o, me.id))) throw Errors.forbidden('Manşeti yalnızca editör ya da kuruluş sahibi belirler.')
      if (on && a.status !== 'PUBLISHED') throw conflict('NOT_PUBLISHED', 'Yalnızca yayındaki haber manşete çıkabilir.')
      await tx.article.updateMany({ where: { outletId: o.id, headline: true }, data: { headline: false } })
      if (on) await tx.article.update({ where: { id }, data: { headline: true } })
      await this.audit.write({ actorUserId: userId, action: on ? 'media.headline_set' : 'media.headline_clear', targetType: 'article', targetId: id, client }, tx)
    })
    return this.article(userId, id)
  }

  async feed(q: { outletId?: string; category?: ArticleCategory; before?: string; limit?: number }): Promise<ArticleBriefDto[]> {
    const rows = await this.prisma.article.findMany({
      where: {
        status: 'PUBLISHED',
        outlet: { status: 'ACTIVE' },
        ...(q.outletId ? { outletId: q.outletId } : {}),
        ...(q.category ? { category: q.category } : {}),
        ...(q.before ? { publishedAt: { lt: new Date(q.before) } } : {}),
      },
      orderBy: { publishedAt: 'desc' },
      take: q.limit ?? ARTICLE_PAGE_SIZE,
      include: this.articleInclude,
    })
    return this.articleBriefs(rows)
  }

  async outletArticles(userId: string, outletId: string, status?: 'SUBMITTED') {
    const me = await this.players.requireProfile(userId)
    if (!status) return this.feed({ outletId, limit: 50 })
    const o = await this.requireOutlet(this.prisma, outletId)
    if (!this.canPublish(await this.roleOf(this.prisma, o, me.id))) throw Errors.forbidden('Onay kuyruğunu yalnızca editörler ve sahip görebilir.')
    const rows = await this.prisma.article.findMany({ where: { outletId, status }, orderBy: { updatedAt: 'asc' }, include: this.articleInclude })
    return this.articleBriefs(rows)
  }

  /** Haberi okur: görünürlük ve abonelik denetimi; tekil okunma sayılır. */
  async article(userId: string, id: string): Promise<ArticleDto> {
    const me = await this.players.requireProfile(userId)
    const a = await this.prisma.article.findUnique({ where: { id }, include: this.articleInclude })
    if (!a) throw Errors.notFound('Haber bulunamadı.')
    const o = await this.requireOutlet(this.prisma, a.outletId)
    const role = await this.roleOf(this.prisma, o, me.id)
    const isMod = await this.isModerator(userId)
    const insider = role !== null || a.authorId === me.id
    if (a.status !== 'PUBLISHED' && !insider && !(a.status === 'HIDDEN' && isMod)) throw Errors.notFound('Haber bulunamadı.')
    const locked = a.status === 'PUBLISHED' && a.subscribersOnly && !insider && !(await this.paidSubscriber(this.prisma, o.id, me.id))
    if (a.status === 'PUBLISHED' && !locked) {
      const inserted = await this.prisma.$executeRaw`INSERT INTO article_reads (article_id, player_id) VALUES (${id}::uuid, ${me.id}::uuid) ON CONFLICT DO NOTHING`
      if (inserted) {
        await this.prisma.article.update({ where: { id }, data: { reads: { increment: 1 } } })
        a.reads += 1
      }
    }
    const [brief] = await this.articleBriefs([a])
    const [mine, reported, ads] = await Promise.all([
      this.prisma.articleReaction.findUnique({ where: { articleId_playerId: { articleId: id, playerId: me.id } } }),
      this.prisma.contentReport.count({ where: { articleId: id, reporterId: me.id } }),
      this.activeAds(this.prisma, o.id),
    ])
    return {
      ...brief!,
      body: locked ? null : a.body,
      locked,
      myReaction: mine?.kind ?? null,
      ads,
      rejectNote: insider ? a.rejectNote : '',
      hiddenReason: a.hiddenReason,
      appeal: a.appealStatus && (insider || isMod) ? { note: a.appealNote ?? '', status: a.appealStatus, createdAt: a.appealedAt!.toISOString() } : null,
      viewer: {
        canEdit: a.authorId === me.id && role !== null && ['DRAFT', 'REJECTED'].includes(a.status),
        canPublish: this.canPublish(role) && o.status === 'ACTIVE',
        canAppeal: a.authorId === me.id && a.status === 'HIDDEN' && a.appealStatus === null,
        canReport: a.status === 'PUBLISHED' && a.authorId !== me.id,
        reported: reported > 0,
      },
    }
  }

  async isModerator(userId: string) {
    const u = await this.prisma.user.findUnique({ where: { id: userId }, select: { role: true } })
    return !!u && u.role !== 'PLAYER'
  }

  /** Okuyabildiği yayındaki haber; değilse 404 / 403. */
  async readable(playerId: string, id: string) {
    const a = await this.prisma.article.findUnique({ where: { id } })
    if (!a || a.status !== 'PUBLISHED') throw Errors.notFound('Yayında böyle bir haber yok.')
    const o = await this.requireOutlet(this.prisma, a.outletId)
    if (a.subscribersOnly && a.authorId !== playerId && !(await this.roleOf(this.prisma, o, playerId)) && !(await this.paidSubscriber(this.prisma, o.id, playerId))) {
      throw Errors.forbidden('Bu haber yalnızca abonelere açık.')
    }
    return a
  }

  async react(userId: string, id: string, reaction: Reaction | null) {
    const me = await this.players.requireProfile(userId)
    await this.readable(me.id, id)
    if (reaction === null) await this.prisma.articleReaction.deleteMany({ where: { articleId: id, playerId: me.id } })
    else
      await this.prisma.articleReaction.upsert({
        where: { articleId_playerId: { articleId: id, playerId: me.id } },
        create: { articleId: id, playerId: me.id, kind: reaction },
        update: { kind: reaction },
      })
    const rows = await this.prisma.articleReaction.groupBy({ by: ['kind'], where: { articleId: id }, _count: true })
    const reactions = { LIKE: 0, DISLIKE: 0, WOW: 0, ANGRY: 0 } as Record<Reaction, number>
    for (const r of rows) reactions[r.kind] = r._count
    return { reactions, myReaction: reaction }
  }

  // ---------------------------------------------------------------------------
  // Abonelik ve reklam
  // ---------------------------------------------------------------------------

  /** Ücretsiz kuruluşta takip; ücretlide 7 günlük abonelik (otomatik yenilenmez). Alıcı aktarım vergisini öder. */
  async subscribe(userId: string, id: string, idempotencyKey: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const key = `media-sub:${me.id}:${idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      const o = await this.lockOutlet(tx, id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      const now = new Date()
      const existing = await tx.mediaSubscription.findUnique({ where: { outletId_playerId: { outletId: id, playerId: me.id } } })
      if (o.subscriptionPrice === 0n) {
        if (!existing) await tx.mediaSubscription.create({ data: { outletId: id, playerId: me.id } })
        return
      }
      if (o.ownerId === me.id) throw Errors.badRequest('OWN_OUTLET', 'Kendi kuruluşunuza abone olmanız gerekmez.')
      const price = o.subscriptionPrice
      const { transferTaxBps } = await this.tax.policy(tx)
      const tax = taxOf(price, transferTaxBps)
      const main = await this.core.playerAccount(tx, me.id)
      if ((await this.core.lockedBalance(tx, main.id)) < price + tax) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Abonelik için ${formatAkce(price + tax)} gerekir (ücret ${formatAkce(price)} + vergi ${formatAkce(tax)}).`)
      const acc = await this.outletAccount(tx, id)
      const lines: LedgerLine[] = [
        { accountId: main.id, amount: -(price + tax) },
        { accountId: acc.id, amount: price },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      await this.ledger.post(tx, { type: 'SUBSCRIPTION', idempotencyKey: key, description: `${o.name} aboneliği (${SUBSCRIPTION_DAYS} gün)`, initiatedByUserId: userId, lines })
      const base = existing?.endsAt && existing.endsAt > now ? existing.endsAt : now
      const endsAt = new Date(base.getTime() + SUBSCRIPTION_DAYS * DAY)
      await tx.mediaSubscription.upsert({ where: { outletId_playerId: { outletId: id, playerId: me.id } }, create: { outletId: id, playerId: me.id, endsAt }, update: { endsAt } })
      await this.core.notifyPlayer(tx, o.ownerId, { kind: 'media.subscriber', title: `${o.name}: yeni abone`, body: `${me.username} ${formatAkce(price)} ödeyerek abone oldu.`, data: { outletId: id } })
      await this.audit.write({ actorUserId: userId, action: 'media.subscribe', targetType: 'media_outlet', targetId: id, client, meta: { price: price.toString() } }, tx)
    })
    return this.detail(userId, id)
  }

  /** Takibi/aboneliği bırakır. Ödenmiş ücret iade edilmez. */
  async unsubscribe(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    await this.prisma.mediaSubscription.deleteMany({ where: { outletId: id, playerId: me.id } })
    return this.detail(userId, id)
  }

  async buyAd(userId: string, id: string, input: Required<Omit<AdInput, 'asCompanyId'>> & { asCompanyId?: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    assertNoPersonalData(input.text)
    const key = `media-ad:${me.id}:${input.idempotencyKey}`
    await this.prisma.$transaction(async (tx) => {
      await this.core.lockPlayers(tx, me.id)
      if (input.asCompanyId) await this.core.lockCompanies(tx, input.asCompanyId)
      const o = await this.lockOutlet(tx, id)
      if (await tx.ledgerTransaction.findUnique({ where: { idempotencyKey: key } })) return
      if (o.adPricePerDay === 0n) throw conflict('ADS_CLOSED', 'Bu kuruluş şu anda reklam kabul etmiyor.')
      let payer: string
      let buyerName = me.username
      if (input.asCompanyId) {
        await this.core.requireManage(tx, input.asCompanyId, me.id)
        payer = (await this.core.companyAccount(tx, input.asCompanyId)).id
        buyerName = (await this.core.requireCompany(tx, input.asCompanyId)).name
      } else payer = (await this.core.playerAccount(tx, me.id)).id
      const amount = o.adPricePerDay * BigInt(input.days)
      const { transferTaxBps } = await this.tax.policy(tx)
      const tax = taxOf(amount, transferTaxBps)
      if ((await this.core.lockedBalance(tx, payer)) < amount + tax) throw Errors.unprocessable('INSUFFICIENT_FUNDS', `Reklam için ${formatAkce(amount + tax)} gerekir (ücret ${formatAkce(amount)} + vergi ${formatAkce(tax)}).`)
      const acc = await this.outletAccount(tx, id)
      const lines: LedgerLine[] = [
        { accountId: payer, amount: -(amount + tax) },
        { accountId: acc.id, amount },
      ]
      if (tax > 0n) lines.push({ accountId: await this.tax.treasuryAccountId(tx), amount: tax })
      const { transaction } = await this.ledger.post(tx, { type: 'ADVERTISEMENT', idempotencyKey: key, description: `${o.name} reklamı (${input.days} gün): ${buyerName}`, initiatedByUserId: userId, lines })
      const now = new Date()
      await tx.advertisement.create({
        data: {
          outletId: id,
          buyerType: input.asCompanyId ? 'COMPANY' : 'PLAYER',
          buyerPlayerId: input.asCompanyId ? null : me.id,
          buyerCompanyId: input.asCompanyId ?? null,
          createdById: me.id,
          text: input.text,
          amount,
          days: input.days,
          startsAt: now,
          endsAt: new Date(now.getTime() + input.days * DAY),
          transactionId: transaction.id,
        },
      })
      await this.core.notifyPlayer(tx, o.ownerId, { kind: 'media.ad', title: `${o.name}: yeni reklam`, body: `${buyerName} ${input.days} günlük reklam verdi (${formatAkce(amount)}).`, data: { outletId: id } })
      await this.audit.write({ actorUserId: userId, action: 'media.ad', targetType: 'media_outlet', targetId: id, client, meta: { days: input.days, company: input.asCompanyId ?? null } }, tx)
    })
    return this.detail(userId, id)
  }

  // ---------------------------------------------------------------------------
  // Ana sayfa / dünya için
  // ---------------------------------------------------------------------------

  latest(limit = 5) {
    return this.feed({ limit })
  }

  async briefById(id: string) {
    const a = await this.prisma.article.findUnique({ where: { id }, include: this.articleInclude })
    if (!a || a.status !== 'PUBLISHED') return null
    return (await this.articleBriefs([a]))[0] ?? null
  }

  async penalizeOutlet(tx: Tx, outletId: string, delta: number) {
    await tx.$executeRaw`UPDATE media_outlets SET reputation = GREATEST(0, LEAST(100, reputation + ${delta}::int)) WHERE id = ${outletId}::uuid`
  }

  static readonly PENALTY = HIDDEN_ARTICLE_REPUTATION_PENALTY
}
