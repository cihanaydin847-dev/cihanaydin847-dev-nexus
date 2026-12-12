import { Module } from '@nestjs/common'
import { NotificationsModule } from '../notifications/notifications.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { PlayersModule } from '../players/players.module.js'
import { CareersCoreModule } from './careers-core.module.js'
import { CareersService } from './careers.service.js'
import { CareersController } from './careers.controller.js'

@Module({
  imports: [CareersCoreModule, NotificationsModule, WorldModule, SeasonsModule, PlayersModule],
  providers: [CareersService],
  controllers: [CareersController],
  exports: [CareersService],
})
export class CareersModule {}
