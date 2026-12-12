import { Module } from '@nestjs/common'
import { PlayersModule } from '../players/players.module.js'
import { ChatAccessService } from './chat-access.service.js'
import { ChatService } from './chat.service.js'
import { ChatController } from './chat.controller.js'

@Module({
  imports: [PlayersModule],
  providers: [ChatAccessService, ChatService],
  controllers: [ChatController],
  exports: [ChatAccessService, ChatService],
})
export class ChatModule {}
