import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common'
import {
  SECTORS,
  companyDepositSchema,
  foundCompanySchema,
  managerSchema,
  productSchema,
  proposalSchema,
  purchaseSchema,
  shareTransferSchema,
  updateCompanySchema,
  updateProductSchema,
  voteSchema,
  type FoundCompanyInput,
  type ProductInput,
  type PurchaseInput,
  type Sector,
} from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { CompaniesService } from './companies.service.js'

const uuid = new ParseUUIDPipe()
const listSchema = z.object({
  q: z.string().trim().max(40).optional(),
  sector: z.enum(SECTORS).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(30),
  offset: z.coerce.number().int().min(0).max(10_000).default(0),
})
const statementSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30), before: z.coerce.bigint().optional() })
const reportSchema = z.object({ days: z.coerce.number().int().min(1).max(90).default(7) })

/** Şirket uç noktaları: kuruluş, yönetim, ürünler, kararlar, hisse devri, rapor. */
@Controller('companies')
export class CompaniesController {
  constructor(private readonly companies: CompaniesService) {}

  @Get()
  list(@Auth() _auth: AuthContext, @Query(new ZodPipe(listSchema)) q: { q?: string; sector?: Sector; limit: number; offset: number }) {
    return this.companies.list(q)
  }

  @Post()
  found(@Auth() auth: AuthContext, @Body(new ZodPipe(foundCompanySchema)) body: Required<FoundCompanyInput>, @Req() req: AppRequest) {
    return this.companies.found(auth.userId, body, clientInfo(req))
  }

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.companies.mine(auth.userId)
  }

  @Patch('products/:productId')
  updateProduct(@Auth() auth: AuthContext, @Param('productId', uuid) productId: string, @Body(new ZodPipe(updateProductSchema)) body: { price?: number; active?: boolean }, @Req() req: AppRequest) {
    return this.companies.updateProduct(auth.userId, productId, body, clientInfo(req))
  }

  @Post('products/:productId/buy')
  buy(@Auth() auth: AuthContext, @Param('productId', uuid) productId: string, @Body(new ZodPipe(purchaseSchema)) body: PurchaseInput, @Req() req: AppRequest) {
    return this.companies.purchase(auth.userId, productId, body, clientInfo(req))
  }

  @Post('proposals/:proposalId/vote')
  vote(@Auth() auth: AuthContext, @Param('proposalId', uuid) proposalId: string, @Body(new ZodPipe(voteSchema)) body: { approve: boolean }, @Req() req: AppRequest) {
    return this.companies.vote(auth.userId, proposalId, body.approve, clientInfo(req))
  }

  @Delete('proposals/:proposalId')
  @HttpCode(204)
  async cancelProposal(@Auth() auth: AuthContext, @Param('proposalId', uuid) proposalId: string) {
    await this.companies.cancelProposal(auth.userId, proposalId)
  }

  @Get(':id')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.companies.detail(auth.userId, id)
  }

  @Patch(':id')
  update(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(updateCompanySchema)) body: { description: string }, @Req() req: AppRequest) {
    return this.companies.update(auth.userId, id, body.description, clientInfo(req))
  }

  @Post(':id/deposit')
  deposit(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(companyDepositSchema)) body: { amount: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.companies.deposit(auth.userId, id, body.amount, body.idempotencyKey, clientInfo(req))
  }

  @Post(':id/managers')
  addManager(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(managerSchema)) body: { username: string }, @Req() req: AppRequest) {
    return this.companies.addManager(auth.userId, id, body.username, clientInfo(req))
  }

  @Delete(':id/managers/:playerId')
  removeManager(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Param('playerId', uuid) playerId: string, @Req() req: AppRequest) {
    return this.companies.removeManager(auth.userId, id, playerId, clientInfo(req))
  }

  @Post(':id/products')
  createProduct(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(productSchema)) body: Required<ProductInput>, @Req() req: AppRequest) {
    return this.companies.createProduct(auth.userId, id, body, clientInfo(req))
  }

  @Post(':id/shares/transfer')
  transferShares(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(shareTransferSchema)) body: { to: string; shares: number }, @Req() req: AppRequest) {
    return this.companies.transferShares(auth.userId, id, body.to, body.shares, clientInfo(req))
  }

  @Get(':id/proposals')
  proposals(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.companies.proposals(auth.userId, id)
  }

  @Post(':id/proposals')
  createProposal(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(proposalSchema)) body: { kind: 'APPOINT_CEO' | 'DIVIDEND' | 'DISSOLVE'; ceoUsername?: string; amount?: number; note: string }, @Req() req: AppRequest) {
    return this.companies.createProposal(auth.userId, id, body, clientInfo(req))
  }

  @Get(':id/report')
  report(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(reportSchema)) q: { days: number }) {
    return this.companies.report(auth.userId, id, q.days)
  }

  @Get(':id/statement')
  statement(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Query(new ZodPipe(statementSchema)) q: { limit: number; before?: bigint }) {
    return this.companies.statement(auth.userId, id, q.limit, q.before)
  }
}
