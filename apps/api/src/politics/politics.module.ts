import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { PlayersModule } from '../players/players.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { CompaniesModule } from '../companies/companies.module.js'
import { PoliticsCoreService } from './politics-core.service.js'
import { PartiesService } from './parties.service.js'
import { ElectionsService } from './elections.service.js'
import { ParliamentService } from './parliament.service.js'
import { GovernmentService } from './government.service.js'
import { PoliticsSchedulerService } from './politics-scheduler.service.js'
import { PoliticsController } from './politics.controller.js'

@Module({
  imports: [LedgerModule, PlayersModule, SeasonsModule, CompaniesModule],
  providers: [PoliticsCoreService, PartiesService, ElectionsService, ParliamentService, GovernmentService, PoliticsSchedulerService],
  controllers: [PoliticsController],
  exports: [PoliticsCoreService, ElectionsService, ParliamentService, GovernmentService],
})
export class PoliticsModule {}
