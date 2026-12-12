import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { PlayersModule } from '../players/players.module.js'
import { SeasonsModule } from '../seasons/seasons.module.js'
import { CompaniesModule } from '../companies/companies.module.js'
import { SportsService } from './sports.service.js'
import { SportsController } from './sports.controller.js'

@Module({
  imports: [LedgerModule, PlayersModule, SeasonsModule, CompaniesModule],
  providers: [SportsService],
  controllers: [SportsController],
  exports: [SportsService],
})
export class SportsModule {}
