import { Module } from '@nestjs/common'
import { PlayersModule } from '../players/players.module.js'
import { LedgerModule } from '../economy/economy.module.js'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { MediaModule } from '../media/media.module.js'
import { HomeService } from './home.service.js'
import { HomeController } from './home.controller.js'

@Module({
  imports: [PlayersModule, LedgerModule, NotificationsModule, WorldModule, SeasonsModule, MediaModule],
  providers: [HomeService],
  controllers: [HomeController],
})
export class HomeModule {}
