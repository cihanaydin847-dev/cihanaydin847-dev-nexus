import { Controller, Get, Query } from '@nestjs/common'
import { paginationSchema } from '@hanedan/shared'
import type { AccountDto, LedgerLineDto } from '@hanedan/shared'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { Errors } from '../common/app-exception.js'
import type { AuthContext } from '../common/request.js'
import { PlayersService } from '../players/players.service.js'
import { LedgerService } from './ledger.service.js'

@Controller('economy')
export class EconomyController {
  constructor(
    private readonly ledger: LedgerService,
    private readonly players: PlayersService,
  ) {}

  @Get('account')
  async account(@Auth() auth: AuthContext): Promise<AccountDto> {
    const profile = await this.players.requireProfile(auth.userId)
    const a = await this.ledger.mainAccount(profile.id)
    return { id: a.id, number: a.number, balance: a.balance.toString() }
  }

  @Get('transactions')
  async transactions(
    @Auth() auth: AuthContext,
    @Query(new ZodPipe(paginationSchema)) q: { limit: number; before?: string },
  ): Promise<LedgerLineDto[]> {
    const profile = await this.players.requireProfile(auth.userId)
    const a = await this.ledger.mainAccount(profile.id)
    if (q.before && !/^\d{1,19}$/.test(q.before)) throw Errors.badRequest('VALIDATION', 'Geçersiz sayfa imleci.')
    return this.ledger.statement(a.id, q.limit, q.before ? BigInt(q.before) : undefined)
  }
}
