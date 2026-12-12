import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import {
  applySchema,
  assignRoleSchema,
  depositSchema,
  dynastyNameSchema,
  foundDynastySchema,
  inviteSchema,
  paginationSchema,
  payoutSchema,
  transferHeadSchema,
  updateDynastySchema,
  type DepositInput,
  type DynastyRole,
  type FoundDynastyInput,
  type InviteInput,
  type PayoutInput,
  type UpdateDynastyInput,
} from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { Errors } from '../common/app-exception.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { DynastiesService } from './dynasties.service.js'

const uuid = new ParseUUIDPipe()
const listSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
  q: z.string().trim().max(32).optional(),
})

@Controller('dynasties')
export class DynastiesController {
  constructor(private readonly dynasties: DynastiesService) {}

  // --- okuma -----------------------------------------------------------------

  @Get()
  list(@Query(new ZodPipe(listSchema)) q: { limit: number; offset: number; q?: string }) {
    return this.dynasties.list(q)
  }

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.dynasties.mine(auth.userId)
  }

  @Get('name-available')
  nameAvailable(@Query(new ZodPipe(z.object({ name: dynastyNameSchema }))) q: { name: string }) {
    return this.dynasties.nameAvailable(q.name)
  }

  @Get('memberships/:profileId')
  memberships(@Param('profileId', uuid) profileId: string) {
    return this.dynasties.membershipHistory(profileId)
  }

  @Get(':id')
  detail(@Param('id', uuid) id: string) {
    return this.dynasties.detail(id)
  }

  @Get(':id/history')
  history(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(paginationSchema)) q: { limit: number; before?: string }) {
    if (q.before && !z.uuid().safeParse(q.before).success) throw Errors.badRequest('VALIDATION', 'Geçersiz sayfa imleci.')
    return this.dynasties.historyOf(auth.userId, id, q.limit, q.before)
  }

  // --- kurma ve ayarlar ----------------------------------------------------------

  @Post()
  found(@Auth() auth: AuthContext, @Body(new ZodPipe(foundDynastySchema)) body: Required<FoundDynastyInput>, @Req() req: AppRequest) {
    return this.dynasties.found(auth.userId, body, clientInfo(req))
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(updateDynastySchema)) body: UpdateDynastyInput, @Req() req: AppRequest) {
    return this.dynasties.update(auth.userId, id, body, clientInfo(req))
  }

  // --- başvurular ------------------------------------------------------------------

  @Post(':id/apply')
  apply(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(applySchema)) body: { message: string }, @Req() req: AppRequest) {
    return this.dynasties.apply(auth.userId, id, body.message, clientInfo(req))
  }

  @Get(':id/applications')
  applications(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.dynasties.listApplications(auth.userId, id)
  }

  @Delete('applications/:appId')
  @HttpCode(204)
  async cancelApplication(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string) {
    await this.dynasties.cancelApplication(auth.userId, appId)
  }

  @Post('applications/:appId/approve')
  @HttpCode(204)
  async approve(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string, @Req() req: AppRequest) {
    await this.dynasties.decideApplication(auth.userId, appId, true, clientInfo(req))
  }

  @Post('applications/:appId/reject')
  @HttpCode(204)
  async reject(@Auth() auth: AuthContext, @Param('appId', uuid) appId: string, @Req() req: AppRequest) {
    await this.dynasties.decideApplication(auth.userId, appId, false, clientInfo(req))
  }

  // --- davetler ----------------------------------------------------------------------

  @Post(':id/invites')
  invite(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(inviteSchema)) body: Required<InviteInput>, @Req() req: AppRequest) {
    return this.dynasties.invite(auth.userId, id, body, clientInfo(req))
  }

  @Get(':id/invites')
  invites(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.dynasties.listInvites(auth.userId, id)
  }

  @Delete('invites/:inviteId')
  @HttpCode(204)
  async revoke(@Auth() auth: AuthContext, @Param('inviteId', uuid) inviteId: string, @Req() req: AppRequest) {
    await this.dynasties.revokeInvite(auth.userId, inviteId, clientInfo(req))
  }

  @Post('invites/:inviteId/accept')
  accept(@Auth() auth: AuthContext, @Param('inviteId', uuid) inviteId: string, @Req() req: AppRequest) {
    return this.dynasties.acceptInvite(auth.userId, inviteId, clientInfo(req))
  }

  @Post('invites/:inviteId/decline')
  @HttpCode(204)
  async decline(@Auth() auth: AuthContext, @Param('inviteId', uuid) inviteId: string) {
    await this.dynasties.declineInvite(auth.userId, inviteId)
  }

  // --- kadro -------------------------------------------------------------------------

  @Post(':id/members/:profileId/role')
  assignRole(
    @Auth() auth: AuthContext,
    @Param('id', uuid) id: string,
    @Param('profileId', uuid) profileId: string,
    @Body(new ZodPipe(assignRoleSchema)) body: { role: DynastyRole },
    @Req() req: AppRequest,
  ) {
    return this.dynasties.assignRole(auth.userId, id, profileId, body.role, clientInfo(req))
  }

  @Post(':id/members/:profileId/kick')
  kick(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('profileId', uuid) profileId: string, @Req() req: AppRequest) {
    return this.dynasties.kick(auth.userId, id, profileId, clientInfo(req))
  }

  @Post(':id/transfer-head')
  transferHead(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(transferHeadSchema)) body: { profileId: string }, @Req() req: AppRequest) {
    return this.dynasties.transferHead(auth.userId, id, body.profileId, clientInfo(req))
  }

  @Post(':id/leave')
  leave(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.dynasties.leave(auth.userId, id, clientInfo(req))
  }

  // --- kasa --------------------------------------------------------------------------

  @Get(':id/treasury')
  treasury(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(paginationSchema)) q: { limit: number; before?: string }) {
    if (q.before && !/^\d{1,19}$/.test(q.before)) throw Errors.badRequest('VALIDATION', 'Geçersiz sayfa imleci.')
    return this.dynasties.treasury(auth.userId, id, q.limit, q.before ? BigInt(q.before) : undefined)
  }

  @Post(':id/treasury/deposit')
  deposit(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(depositSchema)) body: DepositInput, @Req() req: AppRequest) {
    return this.dynasties.deposit(auth.userId, id, body, clientInfo(req))
  }

  @Post(':id/treasury/payout')
  payout(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(payoutSchema)) body: PayoutInput, @Req() req: AppRequest) {
    return this.dynasties.payout(auth.userId, id, body, clientInfo(req))
  }
}
