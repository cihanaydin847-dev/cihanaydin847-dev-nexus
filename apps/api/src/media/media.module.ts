import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { PlayersModule } from '../players/players.module.js'
import { CompaniesModule } from '../companies/companies.module.js'
import { MediaService } from './media.service.js'
import { ContentService } from './content.service.js'
import { MediaController, ModerationController } from './media.controller.js'

@Module({
  imports: [LedgerModule, PlayersModule, CompaniesModule],
  providers: [MediaService, ContentService],
  controllers: [MediaController, ModerationController],
  exports: [MediaService],
})
export class MediaModule {}
