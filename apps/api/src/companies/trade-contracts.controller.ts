import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common'
import { tradeContractSchema, type TradeContractInput } from '@hanedan/shared'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { TradeContractsService } from './trade-contracts.service.js'

const uuid = new ParseUUIDPipe()

/** Ticari sözleşme uç noktaları. */
@Controller('contracts')
export class TradeContractsController {
  constructor(private readonly contracts: TradeContractsService) {}

  @Get('mine')
  mine(@Auth() auth: AuthContext) {
    return this.contracts.mine(auth.userId)
  }

  @Post()
  create(@Auth() auth: AuthContext, @Body(new ZodPipe(tradeContractSchema)) body: Required<Omit<TradeContractInput, 'asCompanyId'>> & Pick<TradeContractInput, 'asCompanyId'>, @Req() req: AppRequest) {
    return this.contracts.create(auth.userId, body, clientInfo(req))
  }

  @Get(':id')
  detail(@Auth() auth: AuthContext, @Param('id', uuid) id: string) {
    return this.contracts.detail(auth.userId, id)
  }

  @Post(':id/accept')
  accept(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.contracts.accept(auth.userId, id, clientInfo(req))
  }

  @Post(':id/decline')
  decline(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.contracts.close(auth.userId, id, 'decline', clientInfo(req))
  }

  @Post(':id/cancel')
  cancel(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.contracts.close(auth.userId, id, 'cancel', clientInfo(req))
  }

  @Post(':id/release')
  release(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.contracts.release(auth.userId, id, clientInfo(req))
  }
}
