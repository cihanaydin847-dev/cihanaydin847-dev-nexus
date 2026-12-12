import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { PlayersModule } from '../players/players.module.js'
import { CareersCoreModule } from '../careers/careers-core.module.js'
import { CompanyCoreService } from './company-core.service.js'
import { CompaniesService } from './companies.service.js'
import { MarketService } from './market.service.js'
import { TradeContractsService } from './trade-contracts.service.js'
import { CompaniesController } from './companies.controller.js'
import { MarketController } from './market.controller.js'
import { TradeContractsController } from './trade-contracts.controller.js'

@Module({
  imports: [LedgerModule, NotificationsModule, WorldModule, SeasonsModule, PlayersModule, CareersCoreModule],
  providers: [CompanyCoreService, CompaniesService, MarketService, TradeContractsService],
  controllers: [CompaniesController, MarketController, TradeContractsController],
  exports: [CompanyCoreService, CompaniesService, MarketService, TradeContractsService],
})
export class CompaniesModule {}
