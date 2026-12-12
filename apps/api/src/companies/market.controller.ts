import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Post, Req } from '@nestjs/common'
import { buySharesSchema, sellOrderSchema, type SellOrderInput } from '@hanedan/shared'
import { Auth } from '../common/decorators.js'
import { ZodPipe } from '../common/zod.pipe.js'
import { clientInfo, type AppRequest, type AuthContext } from '../common/request.js'
import { MarketService } from './market.service.js'

const uuid = new ParseUUIDPipe()

/** Hisse piyasası uç noktaları. */
@Controller('market')
export class MarketController {
  constructor(private readonly market: MarketService) {}

  @Get()
  list(@Auth() _auth: AuthContext) {
    return this.market.list()
  }

  @Get('orders/mine')
  myOrders(@Auth() auth: AuthContext) {
    return this.market.myOrders(auth.userId)
  }

  @Post('orders')
  createOrder(@Auth() auth: AuthContext, @Body(new ZodPipe(sellOrderSchema)) body: SellOrderInput, @Req() req: AppRequest) {
    return this.market.createOrder(auth.userId, body, clientInfo(req))
  }

  @Delete('orders/:id')
  cancelOrder(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Req() req: AppRequest) {
    return this.market.cancelOrder(auth.userId, id, clientInfo(req))
  }

  @Post('orders/:id/buy')
  buy(@Auth() auth: AuthContext, @Param('id', uuid) id: string, @Body(new ZodPipe(buySharesSchema)) body: { shares: number; idempotencyKey: string }, @Req() req: AppRequest) {
    return this.market.buy(auth.userId, id, body.shares, body.idempotencyKey, clientInfo(req))
  }

  @Get(':companyId')
  company(@Auth() auth: AuthContext, @Param('companyId', uuid) companyId: string) {
    return this.market.company(auth.userId, companyId)
  }
}
