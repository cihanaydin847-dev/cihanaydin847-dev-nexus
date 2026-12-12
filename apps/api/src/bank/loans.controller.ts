import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import { loanOfferSchema, loanRepaySchema, loanRequestSchema, type LoanRequestInput } from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { LoansService } from './loans.service.js'

const uuid = new ParseUUIDPipe()
const listSchema = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20), offset: z.coerce.number().int().min(0).max(10_000).default(0) })

/** Oyuncular arası kredi uç noktaları. */
@Controller('loans')
export class LoansController {
  constructor(private readonly loans: LoansService) {}

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.loans.mine(auth.userId)
  }

  @Get('requests')
  requests(@Query(new ZodPipe(listSchema)) q: { limit: number; offset: number }) {
    return this.loans.listRequests(q)
  }

  @Post('requests')
  createRequest(@Auth() auth: AuthContext, @Body(new ZodPipe(loanRequestSchema)) body: LoanRequestInput, @Req() req: AppRequest) {
    return this.loans.createRequest(auth.userId, body, clientInfo(req))
  }

  @Delete('requests/:id')
  @HttpCode(204)
  async cancelRequest(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    await this.loans.cancelRequest(auth.userId, id)
  }

  @Post('offers')
  offer(@Auth() auth: AuthContext, @Body(new ZodPipe(loanOfferSchema)) body: { borrower?: string; requestId?: string; principal: number; rateBps: number; termDays: number; note: string }, @Req() req: AppRequest) {
    return this.loans.makeOffer(auth.userId, body, clientInfo(req))
  }

  @Delete('offers/:id')
  @HttpCode(204)
  async withdraw(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    await this.loans.withdrawOffer(auth.userId, id)
  }

  @Post('offers/:id/decline')
  @HttpCode(204)
  async decline(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    await this.loans.declineOffer(auth.userId, id)
  }

  @Post('offers/:id/accept')
  accept(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.loans.acceptOffer(auth.userId, id, clientInfo(req))
  }

  @Get(':id')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.loans.detail(auth.userId, id)
  }

  @Post(':id/repay')
  repay(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(loanRepaySchema)) body: { amount: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.loans.repay(auth.userId, id, body.amount, body.idempotencyKey, clientInfo(req))
  }

  @Post(':id/forgive')
  forgive(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.loans.forgive(auth.userId, id, clientInfo(req))
  }
}
