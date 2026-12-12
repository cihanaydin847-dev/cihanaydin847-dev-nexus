import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { PlayersModule } from '../players/players.module.js'
import { BankService } from './bank.service.js'
import { LoansService } from './loans.service.js'
import { BankController } from './bank.controller.js'
import { LoansController } from './loans.controller.js'

@Module({
  imports: [LedgerModule, NotificationsModule, WorldModule, SeasonsModule, PlayersModule],
  providers: [BankService, LoansService],
  controllers: [BankController, LoansController],
  exports: [BankService, LoansService],
})
export class BankModule {}
