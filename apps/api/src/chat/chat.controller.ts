import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import { CHAT_PAGE_SIZE, blockSchema, chatKeySchema, markReadSchema, reportSchema, sendMessageSchema, type ReportReason } from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { ChatService } from './chat.service.js'

const uuid = new ParseUUIDPipe()
const keyPipe = new ZodPipe(chatKeySchema)
const idPipe = new ZodPipe(z.string().regex(/^\d{1,19}$/, 'Geçersiz mesaj').transform((v) => BigInt(v)))
const pageSchema = z.object({
  before: z.string().regex(/^\d{1,19}$/).transform((v) => BigInt(v)).optional(),
  after: z.string().regex(/^\d{1,19}$/).transform((v) => BigInt(v)).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(CHAT_PAGE_SIZE),
})

@Controller('chat')
export class ChatController {
  constructor(private readonly chat: ChatService) {}

  @Get('channels')
  channels(@Auth() auth: AuthContext) {
    return this.chat.channels(auth.userId)
  }

  @Get('blocks')
  blocks(@Auth() auth: AuthContext) {
    return this.chat.blocks(auth.userId)
  }

  @Post('blocks')
  block(@Auth() auth: AuthContext, @Body(new ZodPipe(blockSchema)) body: { username: string }, @Req() req: AppRequest) {
    return this.chat.block(auth.userId, body.username, clientInfo(req))
  }

  @Delete('blocks/:playerId')
  unblock(@Auth() auth: AuthContext, @Param('playerId', uuid) playerId: string) {
    return this.chat.unblock(auth.userId, playerId)
  }

  @Delete('messages/:id')
  remove(@Auth() auth: AuthContext, @Param('id', idPipe) id: bigint) {
    return this.chat.remove(auth.userId, id)
  }

  @Post('messages/:id/report')
  report(@Auth() auth: AuthContext, @Param('id', idPipe) id: bigint, @Body(new ZodPipe(reportSchema)) body: { reason: ReportReason; note: string }, @Req() req: AppRequest) {
    return this.chat.report(auth.userId, id, body, clientInfo(req))
  }

  @Get(':key/messages')
  messages(@Auth() auth: AuthContext, @Param('key', keyPipe) key: string, @Query(new ZodPipe(pageSchema)) q: { before?: bigint; after?: bigint; limit: number }) {
    return this.chat.messages(auth.userId, key, q)
  }

  @Post(':key/messages')
  send(@Auth() auth: AuthContext, @Param('key', keyPipe) key: string, @Body(new ZodPipe(sendMessageSchema)) body: { body: string; clientId: string }, @Req() req: AppRequest) {
    return this.chat.send(auth.userId, key, body, clientInfo(req))
  }

  @Post(':key/read')
  @HttpCode(200)
  read(@Auth() auth: AuthContext, @Param('key', keyPipe) key: string, @Body(new ZodPipe(markReadSchema)) body: { lastId: string }) {
    return this.chat.markRead(auth.userId, key, BigInt(body.lastId))
  }
}
