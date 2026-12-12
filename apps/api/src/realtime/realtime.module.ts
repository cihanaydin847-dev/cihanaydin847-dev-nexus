import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module.js'
import { WorldModule } from '../world/world.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { ChatModule } from '../chat/chat.module.js'
import { MediaModule } from '../media/media.module.js'
import { PgListenerService } from './pg-listener.service.js'
import { RealtimeGateway } from './realtime.gateway.js'

@Module({
  imports: [AuthModule, WorldModule, SeasonsModule, ChatModule, MediaModule],
  providers: [PgListenerService, RealtimeGateway],
  exports: [RealtimeGateway],
})
export class RealtimeModule {}
