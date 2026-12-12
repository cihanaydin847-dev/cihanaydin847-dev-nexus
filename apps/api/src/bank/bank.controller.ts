import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req } from '@nestjs/common'
import { recipientSchema, refundSchema, savingsMoveSchema, transferSchema, type SavingsMoveInput } from '@hanedan/shared'
import { z } from 'zod'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { BankService } from './bank.service.js'
import type { LedgerTxType } from '../generated/prisma/enums.js'

const uuid = new ParseUUIDPipe()
const TX_TYPES = [
  'STARTING_GRANT', 'TRANSFER', 'ADMIN_ADJUSTMENT', 'REVERSAL', 'DYNASTY_FOUNDING_FEE', 'DYNASTY_DEPOSIT', 'DYNASTY_PAYOUT', 'DYNASTY_BONUS',
  'DYNASTY_DISSOLUTION', 'SALARY', 'SAVINGS_DEPOSIT', 'SAVINGS_WITHDRAWAL', 'LOAN_DISBURSEMENT', 'LOAN_REPAYMENT',
] as const
const statementSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().regex(/^\d{1,19}$/, 'Geçersiz sayfa imleci').optional(),
  types: z
    .string()
    .optional()
    .transform((v) => (v ? v.split(',').filter(Boolean) : []))
    .pipe(z.array(z.enum(TX_TYPES)).max(TX_TYPES.length)),
})

/** Banka uç noktaları. Bakiyeler yalnızca sunucuda, defter kaydıyla değişir. */
@Controller('bank')
export class BankController {
  constructor(private readonly bank: BankService) {}

  @Get('overview')
  overview(@Auth() auth: AuthContext) {
    return this.bank.overview(auth.userId)
  }

  @Get('recipient')
  recipient(@Query(new ZodPipe(z.object({ to: recipientSchema }))) q: { to: string }) {
    return this.bank.resolveRecipient(q.to)
  }

  @Post('transfers')
  transfer(@Auth() auth: AuthContext, @Body(new ZodPipe(transferSchema)) body: { to: string; amount: number; description: string; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.bank.transfer(auth.userId, body, clientInfo(req))
  }

  @Get('transactions/:id')
  transaction(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.bank.transaction(auth.userId, id)
  }

  @Post('transactions/:id/refund')
  refund(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(refundSchema)) body: { reason: string }, @Req() req: AppRequest) {
    return this.bank.refund(auth.userId, id, body.reason, clientInfo(req))
  }

  @Get('statement/:kind')
  statement(
    @Auth() auth: AuthContext,
    @Param('kind', new ZodPipe(z.enum(['main', 'savings']))) kind: 'main' | 'savings',
    @Query(new ZodPipe(statementSchema)) q: { limit: number; before?: string; types: LedgerTxType[] },
  ) {
    return this.bank.statement(auth.userId, kind === 'main' ? 'MAIN' : 'SAVINGS', q.limit, q.before ? BigInt(q.before) : undefined, q.types)
  }

  @Post('savings')
  openSavings(@Auth() auth: AuthContext, @Req() req: AppRequest) {
    return this.bank.openSavings(auth.userId, clientInfo(req))
  }

  @Post('savings/deposit')
  deposit(@Auth() auth: AuthContext, @Body(new ZodPipe(savingsMoveSchema)) body: SavingsMoveInput, @Req() req: AppRequest) {
    return this.bank.savingsMove(auth.userId, 'deposit', body, clientInfo(req))
  }

  @Post('savings/withdraw')
  withdraw(@Auth() auth: AuthContext, @Body(new ZodPipe(savingsMoveSchema)) body: SavingsMoveInput, @Req() req: AppRequest) {
    return this.bank.savingsMove(auth.userId, 'withdraw', body, clientInfo(req))
  }

  @Get('debts')
  debts(@Auth() auth: AuthContext) {
    return this.bank.debts(auth.userId)
  }

  @Get('economy')
  economy() {
    return this.bank.economyOverview()
  }
}
