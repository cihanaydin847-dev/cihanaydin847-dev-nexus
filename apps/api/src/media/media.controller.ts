import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import {
  ARTICLE_CATEGORIES,
  MEDIA_TYPES,
  adSchema,
  appealSchema,
  articleSchema,
  commentSchema,
  contentReportSchema,
  foundOutletSchema,
  moderationDecisionSchema,
  outletMoneySchema,
  outletPayoutSchema,
  reactSchema,
  rejectArticleSchema,
  staffInviteSchema,
  staffRoleSchema,
  subscribeSchema,
  updateOutletSchema,
  type AdInput,
  type ArticleCategory,
  type ArticleInput,
  type FoundOutletInput,
  type MediaStaffRole,
  type MediaType,
  type ModerationDecision,
  type Reaction,
  type ReportReason,
  type UpdateOutletInput,
} from '@hanedan/shared'
import { z } from 'zod'
import { Auth, MinRole } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { Errors } from '../common/app-exception.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { MediaService } from './media.service.js'
import { ContentService, type ContentType } from './content.service.js'

const uuid = new ParseUUIDPipe()
const listSchema = z.object({ q: z.string().trim().max(40).optional(), type: z.enum(MEDIA_TYPES).optional(), limit: z.coerce.number().int().min(1).max(50).default(30) })
const feedSchema = z.object({ category: z.enum(ARTICLE_CATEGORIES).optional(), before: z.iso.datetime().optional(), limit: z.coerce.number().int().min(1).max(50).default(20) })
const queueSchema = z.object({ status: z.enum(['SUBMITTED']).optional() })
const modTypeSchema = z.enum(['ARTICLE', 'COMMENT', 'CHAT'])

/** Medya: kuruluşlar, kadro, haberler, abonelik, reklam. */
@Controller('media')
export class MediaController {
  constructor(
    private readonly media: MediaService,
    private readonly content: ContentService,
  ) {}

  @Get('outlets')
  list(@Auth() _a: AuthContext, @Query(new ZodPipe(listSchema)) q: { q?: string; type?: MediaType; limit: number }) {
    return this.media.list(q)
  }

  @Post('outlets')
  found(@Auth() auth: AuthContext, @Body(new ZodPipe(foundOutletSchema)) body: Required<FoundOutletInput>, @Req() req: AppRequest) {
    return this.media.found(auth.userId, body, clientInfo(req))
  }

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.media.mine(auth.userId)
  }

  @Get('feed')
  feed(@Auth() _a: AuthContext, @Query(new ZodPipe(feedSchema)) q: { category?: ArticleCategory; before?: string; limit: number }) {
    return this.media.feed(q)
  }

  @Get('outlets/:id')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.media.detail(auth.userId, id)
  }

  @Patch('outlets/:id')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(updateOutletSchema)) body: UpdateOutletInput, @Req() req: AppRequest) {
    return this.media.update(auth.userId, id, body, clientInfo(req))
  }

  @Post('outlets/:id/deposit')
  deposit(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(outletMoneySchema)) body: { amount: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.media.deposit(auth.userId, id, body, clientInfo(req))
  }

  @Post('outlets/:id/payout')
  payout(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(outletPayoutSchema)) body: { to: string; amount: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.media.payout(auth.userId, id, body, clientInfo(req))
  }

  @Post('outlets/:id/staff')
  invite(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(staffInviteSchema)) body: { username: string; role: MediaStaffRole }, @Req() req: AppRequest) {
    return this.media.invite(auth.userId, id, body, clientInfo(req))
  }

  @Post('outlets/:id/invite/accept')
  @HttpCode(200)
  accept(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.respondInvite(auth.userId, id, true, clientInfo(req))
  }

  @Post('outlets/:id/invite/decline')
  @HttpCode(200)
  decline(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.respondInvite(auth.userId, id, false, clientInfo(req))
  }

  @Patch('outlets/:id/staff/:playerId')
  setRole(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Body(new ZodPipe(staffRoleSchema)) body: { role: MediaStaffRole }, @Req() req: AppRequest) {
    return this.media.setStaffRole(auth.userId, id, playerId, body.role, clientInfo(req))
  }

  @Delete('outlets/:id/staff/:playerId')
  removeStaff(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Req() req: AppRequest) {
    return this.media.removeStaff(auth.userId, id, playerId, clientInfo(req))
  }

  @Get('outlets/:id/articles')
  outletArticles(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(queueSchema)) q: { status?: 'SUBMITTED' }) {
    return this.media.outletArticles(auth.userId, id, q.status)
  }

  @Post('outlets/:id/articles')
  createArticle(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(articleSchema)) body: Required<ArticleInput>, @Req() req: AppRequest) {
    return this.media.createArticle(auth.userId, id, body, clientInfo(req))
  }

  @Post('outlets/:id/subscribe')
  @HttpCode(200)
  subscribe(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(subscribeSchema)) body: { idempotencyKey: string }, @Req() req: AppRequest) {
    return this.media.subscribe(auth.userId, id, body.idempotencyKey, clientInfo(req))
  }

  @Delete('outlets/:id/subscribe')
  unsubscribe(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.media.unsubscribe(auth.userId, id)
  }

  @Post('outlets/:id/ads')
  buyAd(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(adSchema)) body: Required<Omit<AdInput, 'asCompanyId'>> & { asCompanyId?: string }, @Req() req: AppRequest) {
    return this.media.buyAd(auth.userId, id, body, clientInfo(req))
  }

  @Get('articles/:id')
  article(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.media.article(auth.userId, id)
  }

  @Patch('articles/:id')
  updateArticle(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(articleSchema)) body: Required<ArticleInput>, @Req() req: AppRequest) {
    return this.media.updateArticle(auth.userId, id, body, clientInfo(req))
  }

  @Delete('articles/:id')
  deleteDraft(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.media.deleteDraft(auth.userId, id)
  }

  @Post('articles/:id/submit')
  @HttpCode(200)
  submit(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.submit(auth.userId, id, clientInfo(req))
  }

  @Post('articles/:id/publish')
  @HttpCode(200)
  publish(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.publish(auth.userId, id, clientInfo(req))
  }

  @Post('articles/:id/reject')
  @HttpCode(200)
  reject(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(rejectArticleSchema)) body: { note: string }, @Req() req: AppRequest) {
    return this.media.reject(auth.userId, id, body.note, clientInfo(req))
  }

  @Post('articles/:id/retract')
  @HttpCode(200)
  retract(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.retract(auth.userId, id, clientInfo(req))
  }

  @Post('articles/:id/headline')
  @HttpCode(200)
  headline(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.setHeadline(auth.userId, id, true, clientInfo(req))
  }

  @Delete('articles/:id/headline')
  clearHeadline(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.media.setHeadline(auth.userId, id, false, clientInfo(req))
  }

  @Post('articles/:id/react')
  @HttpCode(200)
  react(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(reactSchema)) body: { reaction: Reaction | null }) {
    return this.media.react(auth.userId, id, body.reaction)
  }

  @Get('articles/:id/comments')
  comments(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.content.comments(auth.userId, id)
  }

  @Post('articles/:id/comments')
  comment(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(commentSchema)) body: { body: string; clientId: string }, @Req() req: AppRequest) {
    return this.content.comment(auth.userId, id, body, clientInfo(req))
  }

  @Delete('comments/:id')
  deleteComment(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.content.deleteComment(auth.userId, id)
  }

  @Post(':type/:id/report')
  report(
    @Auth() auth: AuthContext,
    @Param('type', new ZodPipe(z.enum(['articles', 'comments']))) type: 'articles' | 'comments',
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(contentReportSchema)) body: { reason: ReportReason; note: string },
    @Req() req: AppRequest,
  ) {
    return this.content.report(auth.userId, type === 'articles' ? 'ARTICLE' : 'COMMENT', id, body, clientInfo(req))
  }

  @Post(':type/:id/appeal')
  appeal(
    @Auth() auth: AuthContext,
    @Param('type', new ZodPipe(z.enum(['articles', 'comments']))) type: 'articles' | 'comments',
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(appealSchema)) body: { note: string },
    @Req() req: AppRequest,
  ) {
    return this.content.appeal(auth.userId, type === 'articles' ? 'ARTICLE' : 'COMMENT', id, body.note, clientInfo(req))
  }
}

/** Moderasyon kuyruğu: şikâyet edilen haber, yorum ve sohbet mesajları; yazar itirazları. */
@Controller('moderation')
export class ModerationController {
  constructor(private readonly content: ContentService) {}

  @Get('queue')
  @MinRole('MODERATOR')
  queue() {
    return this.content.queue()
  }

  @Post(':type/:id/decide')
  @MinRole('MODERATOR')
  @HttpCode(200)
  decide(
    @Auth() auth: AuthContext,
    @Param('type', new ZodPipe(modTypeSchema)) type: ContentType,
    @Param('id') id: string,
    @Body(new ZodPipe(moderationDecisionSchema)) body: { decision: ModerationDecision; note: string },
    @Req() req: AppRequest,
  ) {
    if (type === 'CHAT' ? !/^\d{1,19}$/.test(id) : !z.uuid().safeParse(id).success) throw Errors.badRequest('INVALID_ID', 'Geçersiz içerik kimliği.')
    return this.content.decide(auth.userId, type, id, body.decision, body.note, clientInfo(req))
  }
}

