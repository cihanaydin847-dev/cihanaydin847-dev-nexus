import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req } from '@nestjs/common'
import {
  BUDGET_HOLDERS,
  MINISTRIES,
  OFFICES,
  appointSchema,
  ballotSchema,
  bidSchema,
  candidacySchema,
  endorseSchema,
  foundPartySchema,
  grantSchema,
  lawRemoveSchema,
  lawSchema,
  lawVoteSchema,
  listOrderSchema,
  officeReportSchema,
  partyHandoverSchema,
  partyMoneySchema,
  partyPayoutSchema,
  partyRoleSchema,
  rateCapSchema,
  tenderSchema,
  updatePartySchema,
  type BudgetHolder,
  type FoundPartyInput,
  type GrantInput,
  type LawInput,
  type LawVoteChoice,
  type MinistryOffice,
  type Office,
  type UpdatePartyInput,
} from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { Errors } from '../common/app-exception.js'
import { PartiesService } from './parties.service.js'
import { ElectionsService } from './elections.service.js'
import { ParliamentService } from './parliament.service.js'
import { GovernmentService } from './government.service.js'

const uuid = new ParseUUIDPipe()
const office = (v: string): Office => {
  if (!(OFFICES as readonly string[]).includes(v)) throw Errors.badRequest('INVALID_OFFICE', 'Geçersiz makam.')
  return v as Office
}
const ministry = (v: string): MinistryOffice => {
  if (!(MINISTRIES as readonly string[]).includes(v)) throw Errors.badRequest('INVALID_OFFICE', 'Geçersiz bakanlık.')
  return v as MinistryOffice
}
const holder = (v: string): BudgetHolder => {
  if (!(BUDGET_HOLDERS as readonly string[]).includes(v)) throw Errors.badRequest('INVALID_OFFICE', 'Geçersiz bütçe.')
  return v as BudgetHolder
}
const unendorseSchema = z.object({ outletId: z.uuid('Yayın kuruluşu seçin') })

/** Siyaset: partiler, seçimler, meclis, hükümet. Bütün kararlar ve sonuçlar sunucuda verilir. */
@Controller('politics')
export class PoliticsController {
  constructor(
    private readonly parties: PartiesService,
    private readonly elections: ElectionsService,
    private readonly parliament: ParliamentService,
    private readonly government: GovernmentService,
  ) {}

  @Get()
  home(@Auth() auth: AuthContext) {
    return this.government.home(auth.userId)
  }

  // Partiler -------------------------------------------------------------------

  @Get('parties')
  partyList(@Auth() _a: AuthContext) {
    return this.parties.list()
  }

  @Post('parties')
  foundParty(@Auth() auth: AuthContext, @Body(new ZodPipe(foundPartySchema)) body: Required<FoundPartyInput>, @Req() req: AppRequest) {
    return this.parties.found(auth.userId, body, clientInfo(req))
  }

  @Get('parties/:id')
  party(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.parties.detail(auth.userId, id)
  }

  @Patch('parties/:id')
  updateParty(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(updatePartySchema)) body: UpdatePartyInput) {
    return this.parties.update(auth.userId, id, body)
  }

  @Post('parties/:id/join')
  @HttpCode(200)
  join(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.parties.join(auth.userId, id)
  }

  @Post('parties/:id/leave')
  @HttpCode(200)
  leave(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.parties.leave(auth.userId, id)
  }

  @Post('parties/:id/applications/:playerId/accept')
  @HttpCode(200)
  acceptApplication(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Req() req: AppRequest) {
    return this.parties.decideApplication(auth.userId, id, playerId, true, clientInfo(req))
  }

  @Post('parties/:id/applications/:playerId/reject')
  @HttpCode(200)
  rejectApplication(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Req() req: AppRequest) {
    return this.parties.decideApplication(auth.userId, id, playerId, false, clientInfo(req))
  }

  @Patch('parties/:id/members/:playerId')
  setRole(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Body(new ZodPipe(partyRoleSchema)) body: { role: 'BOARD' | 'MEMBER' }) {
    return this.parties.setRole(auth.userId, id, playerId, body.role)
  }

  @Delete('parties/:id/members/:playerId')
  removeMember(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Req() req: AppRequest) {
    return this.parties.removeMember(auth.userId, id, playerId, clientInfo(req))
  }

  @Post('parties/:id/handover')
  @HttpCode(200)
  handover(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(partyHandoverSchema)) body: { playerId: string }, @Req() req: AppRequest) {
    return this.parties.handover(auth.userId, id, body.playerId, clientInfo(req))
  }

  @Post('parties/:id/donate')
  @HttpCode(200)
  donate(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(partyMoneySchema)) body: { amount: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.parties.donate(auth.userId, id, body, clientInfo(req))
  }

  @Post('parties/:id/payout')
  @HttpCode(200)
  payout(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(partyPayoutSchema)) body: { username: string; amount: number; note: string; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.parties.payout(auth.userId, id, body, clientInfo(req))
  }

  // Seçimler -------------------------------------------------------------------

  @Get('elections')
  electionList(@Auth() _a: AuthContext) {
    return this.elections.list()
  }

  @Get('elections/:id')
  election(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.elections.detail(auth.userId, id)
  }

  @Post('elections/:id/candidacy')
  register(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(candidacySchema)) body: { platform: string; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.elections.register(auth.userId, id, body, clientInfo(req))
  }

  @Delete('elections/:id/candidacy')
  withdraw(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.elections.withdraw(auth.userId, id)
  }

  @Post('elections/:id/list')
  @HttpCode(200)
  reorder(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(listOrderSchema)) body: { candidateIds: string[] }) {
    return this.elections.reorder(auth.userId, id, body.candidateIds)
  }

  @Delete('elections/:id/candidates/:candidateId')
  removeCandidate(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('candidateId', uuid) candidateId: string, @Req() req: AppRequest) {
    return this.elections.removeCandidate(auth.userId, id, candidateId, clientInfo(req))
  }

  @Post('elections/:id/vote')
  @HttpCode(200)
  vote(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(ballotSchema)) body: { partyId?: string; candidateId?: string }, @Req() req: AppRequest) {
    return this.elections.vote(auth.userId, id, body, clientInfo(req))
  }

  @Post('elections/:id/endorse')
  @HttpCode(200)
  endorse(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(endorseSchema)) body: { outletId: string; partyId?: string; candidateId?: string; note: string }) {
    return this.elections.endorse(auth.userId, id, body)
  }

  @Post('elections/:id/unendorse')
  @HttpCode(200)
  unendorse(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(unendorseSchema)) body: { outletId: string }) {
    return this.elections.unendorse(auth.userId, id, body.outletId)
  }

  // Meclis ---------------------------------------------------------------------

  @Get('parliament')
  parliamentOverview(@Auth() auth: AuthContext) {
    return this.parliament.overview(auth.userId)
  }

  @Post('laws')
  propose(@Auth() auth: AuthContext, @Body(new ZodPipe(lawSchema)) body: LawInput & { body: string }, @Req() req: AppRequest) {
    return this.parliament.propose(auth.userId, body, clientInfo(req))
  }

  @Get('laws/:id')
  law(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.parliament.detail(auth.userId, id)
  }

  @Post('laws/:id/vote')
  @HttpCode(200)
  lawVote(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(lawVoteSchema)) body: { choice: LawVoteChoice }, @Req() req: AppRequest) {
    return this.parliament.vote(auth.userId, id, body.choice, clientInfo(req))
  }

  @Post('laws/:id/withdraw')
  @HttpCode(200)
  lawWithdraw(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.parliament.withdraw(auth.userId, id)
  }

  @Post('laws/:id/remove')
  @HttpCode(200)
  lawRemove(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(lawRemoveSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.parliament.remove(auth.userId, id, body.reason, clientInfo(req))
  }

  // Hükümet --------------------------------------------------------------------

  @Get('government')
  governmentOverview(@Auth() auth: AuthContext) {
    return this.government.overview(auth.userId)
  }

  @Post('government/appoint')
  @HttpCode(200)
  appoint(@Auth() auth: AuthContext, @Body(new ZodPipe(appointSchema)) body: { office: MinistryOffice; username: string }, @Req() req: AppRequest) {
    return this.government.appoint(auth.userId, body, clientInfo(req))
  }

  @Post('government/dismiss/:office')
  @HttpCode(200)
  dismiss(@Auth() auth: AuthContext, @Param('office') o: string, @Req() req: AppRequest) {
    return this.government.dismiss(auth.userId, ministry(o), clientInfo(req))
  }

  @Post('offices/:office/resign')
  @HttpCode(200)
  resign(@Auth() auth: AuthContext, @Param('office') o: string, @Req() req: AppRequest) {
    return this.government.resign(auth.userId, office(o), clientInfo(req))
  }

  @Post('budgets/:holder/grants')
  grant(@Auth() auth: AuthContext, @Param('holder') h: string, @Body(new ZodPipe(grantSchema)) body: Required<GrantInput>, @Req() req: AppRequest) {
    return this.government.grant(auth.userId, holder(h), body, clientInfo(req))
  }

  @Post('tenders')
  createTender(@Auth() auth: AuthContext, @Body(new ZodPipe(tenderSchema)) body: { title: string; description: string; maxPrice: number; hours: number }, @Req() req: AppRequest) {
    return this.government.createTender(auth.userId, body, clientInfo(req))
  }

  @Post('tenders/:id/bid')
  @HttpCode(200)
  bid(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(bidSchema)) body: { companyId: string; price: number }, @Req() req: AppRequest) {
    return this.government.bid(auth.userId, id, body, clientInfo(req))
  }

  @Post('reports')
  report(@Auth() auth: AuthContext, @Body(new ZodPipe(officeReportSchema)) body: { title: string; body: string }, @Req() req: AppRequest) {
    return this.government.publishReport(auth.userId, body, clientInfo(req))
  }

  @Post('central-bank/rate-cap')
  @HttpCode(200)
  rateCap(@Auth() auth: AuthContext, @Body(new ZodPipe(rateCapSchema)) body: { maxLoanRateBps: number }, @Req() req: AppRequest) {
    return this.government.setRateCap(auth.userId, body.maxLoanRateBps, clientInfo(req))
  }
}
