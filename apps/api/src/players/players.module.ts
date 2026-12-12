import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { PlayersService } from './players.service.js'
import { PlayersController } from './players.controller.js'

@Module({
  imports: [LedgerModule, NotificationsModule, WorldModule, SeasonsModule],
  providers: [PlayersService],
  controllers: [PlayersController],
  exports: [PlayersService],
})
export class PlayersModule {}
