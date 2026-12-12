import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import {
  SPORTS,
  boardInviteSchema,
  clubDepositSchema,
  foundClubSchema,
  sponsorSchema,
  transferOfferSchema,
  updateClubSchema,
  type FoundClubInput,
  type Sport,
  type SponsorInput,
  type TransferOfferInput,
} from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { SportsService } from './sports.service.js'

const uuid = new ParseUUIDPipe()
const listSchema = z.object({ sport: z.enum(SPORTS).optional(), limit: z.coerce.number().int().min(1).max(50).default(30) })
const registerSchema = z.object({ clubId: z.uuid('Kulüp seçin') })

/** Spor: kulüpler, yönetim kurulu, transferler, antrenman, taraftar, sponsorluk, ligler. */
@Controller('sports')
export class SportsController {
  constructor(private readonly sports: SportsService) {}

  @Get('clubs')
  list(@Auth() _a: AuthContext, @Query(new ZodPipe(listSchema)) q: { sport?: Sport; limit: number }) {
    return this.sports.list(q)
  }

  @Post('clubs')
  found(@Auth() auth: AuthContext, @Body(new ZodPipe(foundClubSchema)) body: Required<FoundClubInput>, @Req() req: AppRequest) {
    return this.sports.found(auth.userId, body, clientInfo(req))
  }

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.sports.mine(auth.userId)
  }

  @Get('clubs/:id')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.sports.detail(auth.userId, id)
  }

  @Patch('clubs/:id')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(updateClubSchema)) body: { description: string }, @Req() req: AppRequest) {
    return this.sports.update(auth.userId, id, body.description, clientInfo(req))
  }

  @Post('clubs/:id/deposit')
  deposit(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(clubDepositSchema)) body: { amount: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.sports.deposit(auth.userId, id, body, clientInfo(req))
  }

  @Post('clubs/:id/board')
  inviteBoard(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(boardInviteSchema)) body: { username: string }, @Req() req: AppRequest) {
    return this.sports.inviteBoard(auth.userId, id, body.username, clientInfo(req))
  }

  @Post('clubs/:id/board/accept')
  @HttpCode(200)
  acceptBoard(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.sports.respondBoard(auth.userId, id, true, clientInfo(req))
  }

  @Post('clubs/:id/board/decline')
  @HttpCode(200)
  declineBoard(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.sports.respondBoard(auth.userId, id, false, clientInfo(req))
  }

  @Delete('clubs/:id/members/:playerId')
  removeMember(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Req() req: AppRequest) {
    return this.sports.removeMember(auth.userId, id, playerId, clientInfo(req))
  }

  @Post('clubs/:id/transfers')
  offer(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(transferOfferSchema)) body: Required<TransferOfferInput>, @Req() req: AppRequest) {
    return this.sports.offer(auth.userId, id, body, clientInfo(req))
  }

  @Get('clubs/:id/transfers')
  clubTransfers(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.sports.clubTransfers(auth.userId, id)
  }

  @Post('clubs/:id/fan')
  @HttpCode(200)
  follow(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.sports.follow(auth.userId, id)
  }

  @Delete('clubs/:id/fan')
  unfollow(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.sports.unfollow(auth.userId, id)
  }

  @Post('clubs/:id/sponsor')
  sponsor(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(sponsorSchema)) body: Required<SponsorInput>, @Req() req: AppRequest) {
    return this.sports.sponsor(auth.userId, id, body, clientInfo(req))
  }

  @Post('train')
  @HttpCode(200)
  train(@Auth() auth: AuthContext) {
    return this.sports.train(auth.userId)
  }

  @Get('transfers')
  transfers(@Auth() auth: AuthContext) {
    return this.sports.transfers(auth.userId)
  }

  @Get('transfers/:id')
  transfer(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.sports.transfer(auth.userId, id)
  }

  @Post('transfers/:id/accept')
  @HttpCode(200)
  accept(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.sports.accept(auth.userId, id, clientInfo(req))
  }

  @Post('transfers/:id/decline')
  @HttpCode(200)
  decline(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.sports.decline(auth.userId, id, clientInfo(req))
  }

  @Post('transfers/:id/cancel')
  @HttpCode(200)
  cancel(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.sports.cancel(auth.userId, id, clientInfo(req))
  }

  @Get('leagues')
  leagues(@Auth() _a: AuthContext) {
    return this.sports.leagues()
  }

  @Get('leagues/:id')
  league(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.sports.league(auth.userId, id)
  }

  @Post('leagues/:id/register')
  register(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(registerSchema)) body: { clubId: string }, @Req() req: AppRequest) {
    return this.sports.register(auth.userId, id, body.clubId, clientInfo(req))
  }
}
