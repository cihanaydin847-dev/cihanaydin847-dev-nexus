import { Injectable } from '@nestjs/common'
import {
  CONTENT_REPORT_HIDE_THRESHOLD,
  HIDDEN_ARTICLE_REPUTATION_PENALTY,
  type CommentDto,
  type ModerationDecision,
  type ModerationItemDto,
  type ReportReason,
} from '@hanedan/shared'
import { PrismaService, type Tx } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { AuditService } from '../core/audit.service.js'
import { Errors } from '../common/app-exception.js'
import { isUniqueViolation } from '../common/db-errors.js'
import type { ClientInfo } from '../common/request.js'
import { PlayersService } from '../players/players.service.js'
import { CompanyCoreService } from '../companies/company-core.service.js'
import { MediaService, assertNoPersonalData } from './media.service.js'

const playerSel = { select: { id: true, username: true, avatar: true } } as const
export type ContentType = 'ARTICLE' | 'COMMENT' | 'CHAT'
const COMMENT_RATE_WINDOW = 30
const COMMENT_RATE_MAX = 5

/**
 * İçerik güvenliği: haber yorumları, şikâyet (haber/yorum), otomatik gizleme, yazar itirazı ve moderatör kararı.
 * Sohbet mesajlarının şikâyetleri (Aşama 7) de aynı moderasyon kuyruğunda karara bağlanır.
 */
@Injectable()
export class ContentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly media: MediaService,
    private readonly core: CompanyCoreService,
    private readonly players: PlayersService,
    private readonly audit: AuditService,
  ) {}

  // ---------------------------------------------------------------------------
  // Yorumlar
  // ---------------------------------------------------------------------------

  async comments(userId: string, articleId: string): Promise<CommentDto[]> {
    const me = await this.players.requireProfile(userId)
    await this.media.readable(me.id, articleId)
    const rows = await this.prisma.articleComment.findMany({
      where: { articleId, OR: [{ hiddenAt: null }, { authorId: me.id, hiddenReason: { not: 'DELETED' } }] },
      orderBy: { createdAt: 'asc' },
      take: 200,
      include: { author: playerSel },
    })
    return rows.map((c) => ({
      id: c.id,
      author: c.author,
      body: c.body,
      hidden: c.hiddenAt !== null,
      mine: c.authorId === me.id,
      canAppeal: c.authorId === me.id && c.hiddenAt !== null && c.appealStatus === null,
      appealStatus: c.authorId === me.id ? c.appealStatus : null,
      createdAt: c.createdAt.toISOString(),
    }))
  }

  async comment(userId: string, articleId: string, input: { body: string; clientId: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    await this.media.readable(me.id, articleId)
    assertNoPersonalData(input.body)
    const prior = await this.prisma.articleComment.findUnique({ where: { authorId_clientId: { authorId: me.id, clientId: input.clientId } } })
    if (!prior) {
      const k = `media:comment-rate:${me.id}`
      const n = await this.redis.incr(k)
      if (n === 1) await this.redis.expire(k, COMMENT_RATE_WINDOW)
      if (n > COMMENT_RATE_MAX) throw Errors.tooMany(`Çok hızlı yorum yazıyorsunuz. ${COMMENT_RATE_WINDOW} saniyede en fazla ${COMMENT_RATE_MAX} yorum.`)
      try {
        const c = await this.prisma.articleComment.create({ data: { articleId, authorId: me.id, body: input.body, clientId: input.clientId } })
        await this.audit.write({ actorUserId: userId, action: 'media.comment', targetType: 'article_comment', targetId: c.id, client })
        const a = await this.prisma.article.findUnique({ where: { id: articleId }, select: { authorId: true, title: true } })
        if (a && a.authorId !== me.id) {
          await this.prisma.$transaction((tx) => this.core.notifyPlayer(tx, a.authorId, { kind: 'media.comment', title: `Haberinize yorum: ${a.title}`, body: `${me.username}: ${input.body.slice(0, 120)}`, data: { articleId } }))
        }
      } catch (e) {
        if (!isUniqueViolation(e)) throw e
      }
    }
    return this.comments(userId, articleId)
  }

  async deleteComment(userId: string, id: string) {
    const me = await this.players.requireProfile(userId)
    const r = await this.prisma.articleComment.updateMany({ where: { id, authorId: me.id, hiddenAt: null }, data: { hiddenAt: new Date(), hiddenReason: 'DELETED' } })
    if (!r.count) throw Errors.notFound('Silinebilir bir yorumunuz bulunamadı.')
    return { ok: true }
  }

  // ---------------------------------------------------------------------------
  // Şikâyet ve otomatik gizleme
  // ---------------------------------------------------------------------------

  async report(userId: string, type: 'ARTICLE' | 'COMMENT', id: string, input: { reason: ReportReason; note: string }, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const hidden = await this.prisma.$transaction(async (tx) => {
      if (type === 'ARTICLE') {
        const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM articles WHERE id = ${id}::uuid FOR UPDATE`
        if (!row) throw Errors.notFound('Haber bulunamadı.')
        const a = (await tx.article.findUnique({ where: { id } }))!
        if (a.status !== 'PUBLISHED' && a.status !== 'HIDDEN') throw Errors.notFound('Yayında böyle bir haber yok.')
        if (a.authorId === me.id) throw Errors.badRequest('OWN_CONTENT', 'Kendi haberinizi şikâyet edemezsiniz.')
        await this.createReport(tx, { reporterId: me.id, articleId: id, reason: input.reason, note: input.note })
        const n = await tx.contentReport.count({ where: { articleId: id, status: 'OPEN' } })
        if (n >= CONTENT_REPORT_HIDE_THRESHOLD && a.status === 'PUBLISHED') {
          await this.hideArticle(tx, a.id, 'REPORTED')
          return true
        }
        return false
      }
      const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM article_comments WHERE id = ${id}::uuid FOR UPDATE`
      if (!row) throw Errors.notFound('Yorum bulunamadı.')
      const c = (await tx.articleComment.findUnique({ where: { id } }))!
      if (c.hiddenReason === 'DELETED') throw Errors.notFound('Yorum bulunamadı.')
      if (c.authorId === me.id) throw Errors.badRequest('OWN_CONTENT', 'Kendi yorumunuzu şikâyet edemezsiniz.')
      await this.createReport(tx, { reporterId: me.id, commentId: id, reason: input.reason, note: input.note })
      const n = await tx.contentReport.count({ where: { commentId: id, status: 'OPEN' } })
      if (n >= CONTENT_REPORT_HIDE_THRESHOLD && c.hiddenAt === null) {
        await tx.articleComment.update({ where: { id }, data: { hiddenAt: new Date(), hiddenReason: 'REPORTED' } })
        await this.core.notifyPlayer(tx, c.authorId, { kind: 'media.comment_hidden', title: 'Yorumunuz şikâyetler nedeniyle gizlendi', body: 'Moderatör inceleyecek. Haber sayfasından itiraz edebilirsiniz.', data: { articleId: c.articleId } })
        return true
      }
      return false
    })
    await this.audit.write({ actorUserId: userId, action: 'media.report', targetType: type === 'ARTICLE' ? 'article' : 'article_comment', targetId: id, client, meta: { reason: input.reason, hidden } })
    return { ok: true, hidden }
  }

  private async createReport(tx: Tx, data: { reporterId: string; articleId?: string; commentId?: string; reason: ReportReason; note: string }) {
    try {
      await tx.contentReport.create({ data })
    } catch (e) {
      if (isUniqueViolation(e)) throw Errors.conflict('ALREADY_REPORTED', 'Bu içeriği zaten şikâyet ettiniz.')
      throw e
    }
  }

  /** Haberi gizler: manşetten iner, kuruluş itibar kaybeder, "medya krizi" gündeme düşer, yazar ve sahip bilgilendirilir. */
  private async hideArticle(tx: Tx, id: string, reason: 'REPORTED' | 'MODERATOR') {
    const a = (await tx.article.findUnique({ where: { id }, include: { outlet: true } }))!
    await tx.article.update({ where: { id }, data: { status: 'HIDDEN', hiddenAt: new Date(), hiddenReason: reason, headline: false } })
    await this.media.penalizeOutlet(tx, a.outletId, -HIDDEN_ARTICLE_REPUTATION_PENALTY)
    await this.core.record(tx, {
      kind: 'media.crisis',
      title: `Medya krizi: ${a.outlet.name}`,
      body: `"${a.title}" başlıklı haber ${reason === 'REPORTED' ? 'okur şikâyetleri üzerine' : 'moderasyon kararıyla'} yayından kaldırıldı. Kuruluş ${HIDDEN_ARTICLE_REPUTATION_PENALTY} itibar puanı kaybetti.`,
      importance: 2,
      data: { outletId: a.outletId, articleId: id },
    })
    const n = { kind: 'media.article_hidden', title: `Haber gizlendi: ${a.title}`, body: reason === 'REPORTED' ? 'Şikâyet eşiği aşıldı; moderatör inceleyecek. Yazar itiraz edebilir.' : 'Moderatör kararıyla gizlendi. Yazar itiraz edebilir.', data: { articleId: id } }
    await this.core.notifyPlayer(tx, a.authorId, n)
    if (a.outlet.ownerId !== a.authorId) await this.core.notifyPlayer(tx, a.outlet.ownerId, n)
  }

  // ---------------------------------------------------------------------------
  // İtiraz
  // ---------------------------------------------------------------------------

  async appeal(userId: string, type: 'ARTICLE' | 'COMMENT', id: string, note: string, client: ClientInfo) {
    const me = await this.players.requireProfile(userId)
    const data = { appealNote: note, appealStatus: 'PENDING' as const, appealedAt: new Date() }
    const r =
      type === 'ARTICLE'
        ? await this.prisma.article.updateMany({ where: { id, authorId: me.id, status: 'HIDDEN', appealStatus: null }, data })
        : await this.prisma.articleComment.updateMany({ where: { id, authorId: me.id, hiddenReason: { in: ['REPORTED', 'MODERATOR'] }, appealStatus: null }, data })
    if (!r.count) throw Errors.conflict('CANNOT_APPEAL', 'İtiraz edilebilecek gizlenmiş bir içeriğiniz yok (her içerik için bir kez itiraz edilebilir).')
    await this.audit.write({ actorUserId: userId, action: 'media.appeal', targetType: type === 'ARTICLE' ? 'article' : 'article_comment', targetId: id, client })
    return { ok: true }
  }

  // ---------------------------------------------------------------------------
  // Moderasyon (moderatör ve üstü)
  // ---------------------------------------------------------------------------

  async queue(): Promise<ModerationItemDto[]> {
    const reportInc = { where: { status: 'OPEN' as const }, include: { reporter: { select: { username: true } } }, orderBy: { createdAt: 'asc' as const } }
    const [articles, comments, messages] = await Promise.all([
      this.prisma.article.findMany({
        where: { OR: [{ reports: { some: { status: 'OPEN' } } }, { appealStatus: 'PENDING' }] },
        include: { author: playerSel, outlet: { select: { name: true } }, reports: reportInc },
        take: 50,
      }),
      this.prisma.articleComment.findMany({
        where: { OR: [{ reports: { some: { status: 'OPEN' } } }, { appealStatus: 'PENDING' }] },
        include: { author: playerSel, article: { select: { title: true } }, reports: reportInc },
        take: 50,
      }),
      this.prisma.chatMessage.findMany({
        where: { reports: { some: { status: 'OPEN' } } },
        include: { sender: playerSel, reports: reportInc },
        take: 50,
      }),
    ])
    const rep = (rs: Array<{ reason: ReportReason; note: string; reporter: { username: string }; createdAt: Date }>) =>
      rs.map((r) => ({ reason: r.reason, note: r.note, reporter: r.reporter.username, createdAt: r.createdAt.toISOString() }))
    const items: ModerationItemDto[] = [
      ...articles.map((a) => ({
        type: 'ARTICLE' as const,
        id: a.id,
        author: { id: a.author.id, username: a.author.username },
        excerpt: `${a.title} — ${a.body.slice(0, 280)}`,
        hidden: a.status === 'HIDDEN',
        reports: rep(a.reports),
        appeal: a.appealStatus === 'PENDING' ? { note: a.appealNote ?? '', createdAt: a.appealedAt!.toISOString() } : null,
        context: a.outlet.name,
      })),
      ...comments.map((c) => ({
        type: 'COMMENT' as const,
        id: c.id,
        author: { id: c.author.id, username: c.author.username },
        excerpt: c.body,
        hidden: c.hiddenAt !== null,
        reports: rep(c.reports),
        appeal: c.appealStatus === 'PENDING' ? { note: c.appealNote ?? '', createdAt: c.appealedAt!.toISOString() } : null,
        context: `Yorum · ${c.article.title}`,
      })),
      ...messages.map((m) => ({
        type: 'CHAT' as const,
        id: m.id.toString(),
        author: { id: m.sender.id, username: m.sender.username },
        excerpt: m.body,
        hidden: m.hiddenAt !== null,
        reports: rep(m.reports),
        appeal: null,
        context: `Sohbet · ${m.kind}`,
      })),
    ]
    return items.sort((a, b) => (a.reports[0]?.createdAt ?? a.appeal?.createdAt ?? '').localeCompare(b.reports[0]?.createdAt ?? b.appeal?.createdAt ?? ''))
  }

  /**
   * Moderatör kararı. RESTORE: içerik yeniden görünür, şikâyetler reddedilir, itiraz kabul edilir (haberde itibar geri verilir).
   * HIDE: içerik gizli kalır/gizlenir, şikâyetler haklı bulunur, itiraz reddedilir.
   */
  async decide(userId: string, type: ContentType, id: string, decision: ModerationDecision, note: string, client: ClientInfo) {
    await this.prisma.$transaction(async (tx) => {
      const reportStatus = decision === 'RESTORE' ? 'DISMISSED' : 'RESOLVED'
      const appealStatus = decision === 'RESTORE' ? 'ACCEPTED' : 'REJECTED'
      if (type === 'ARTICLE') {
        const [row] = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM articles WHERE id = ${id}::uuid FOR UPDATE`
        if (!row) throw Errors.notFound('Haber bulunamadı.')
        const a = (await tx.article.findUnique({ where: { id } }))!
        if (decision === 'RESTORE' && a.status === 'HIDDEN') {
          await tx.article.update({ where: { id }, data: { status: 'PUBLISHED', hiddenAt: null, hiddenReason: null } })
          await this.media.penalizeOutlet(tx, a.outletId, HIDDEN_ARTICLE_REPUTATION_PENALTY)
        } else if (decision === 'HIDE' && a.status === 'PUBLISHED') await this.hideArticle(tx, id, 'MODERATOR')
        if (a.appealStatus === 'PENDING') await tx.article.update({ where: { id }, data: { appealStatus } })
        await tx.contentReport.updateMany({ where: { articleId: id, status: 'OPEN' }, data: { status: reportStatus } })
        await this.core.notifyPlayer(tx, a.authorId, { kind: 'media.moderation', title: `Moderasyon kararı: ${a.title}`, body: `${decision === 'RESTORE' ? 'Haber yeniden yayında.' : 'Haber gizli kalacak.'}${note ? ' Not: ' + note : ''}`, data: { articleId: id } })
      } else if (type === 'COMMENT') {
        const c = await tx.articleComment.findUnique({ where: { id } })
        if (!c) throw Errors.notFound('Yorum bulunamadı.')
        if (decision === 'RESTORE' && c.hiddenReason !== 'DELETED') await tx.articleComment.update({ where: { id }, data: { hiddenAt: null, hiddenReason: null } })
        if (decision === 'HIDE' && c.hiddenAt === null) await tx.articleComment.update({ where: { id }, data: { hiddenAt: new Date(), hiddenReason: 'MODERATOR' } })
        if (c.appealStatus === 'PENDING') await tx.articleComment.update({ where: { id }, data: { appealStatus } })
        await tx.contentReport.updateMany({ where: { commentId: id, status: 'OPEN' }, data: { status: reportStatus } })
        await this.core.notifyPlayer(tx, c.authorId, { kind: 'media.moderation', title: 'Yorumunuz için moderasyon kararı', body: `${decision === 'RESTORE' ? 'Yorum yeniden görünür.' : 'Yorum gizli kalacak.'}${note ? ' Not: ' + note : ''}`, data: { articleId: c.articleId } })
      } else {
        if (!/^\d{1,19}$/.test(id)) throw Errors.notFound('Mesaj bulunamadı.')
        const mid = BigInt(id)
        const m = await tx.chatMessage.findUnique({ where: { id: mid } })
        if (!m) throw Errors.notFound('Mesaj bulunamadı.')
        if (decision === 'RESTORE' && m.hiddenReason !== 'DELETED') await tx.chatMessage.update({ where: { id: mid }, data: { hiddenAt: null, hiddenReason: null } })
        if (decision === 'HIDE' && m.hiddenAt === null) await tx.chatMessage.update({ where: { id: mid }, data: { hiddenAt: new Date(), hiddenReason: 'MODERATOR' } })
        await tx.contentReport.updateMany({ where: { messageId: mid, status: 'OPEN' }, data: { status: reportStatus } })
      }
      await this.audit.write({ actorUserId: userId, action: 'moderation.decide', targetType: type.toLowerCase(), targetId: id, client, meta: { decision, note } }, tx)
    })
    return { ok: true }
  }
}
