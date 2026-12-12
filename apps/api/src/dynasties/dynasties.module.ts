import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { PlayersModule } from '../players/players.module.js'
import { CareersCoreModule } from '../careers/careers-core.module.js'
import { DynastiesService } from './dynasties.service.js'
import { DynastiesController } from './dynasties.controller.js'

@Module({
  imports: [LedgerModule, NotificationsModule, WorldModule, SeasonsModule, PlayersModule, CareersCoreModule],
  providers: [DynastiesService],
  controllers: [DynastiesController],
  exports: [DynastiesService],
})
export class DynastiesModule {}
