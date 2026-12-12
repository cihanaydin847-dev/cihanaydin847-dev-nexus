import { Module } from '@nestjs/common'
import { LedgerModule } from './economy.module.js'
import { PlayersModule } from '../players/players.module.js'
import { EconomyController } from './economy.controller.js'

@Module({ imports: [LedgerModule, PlayersModule], controllers: [EconomyController] })
export class EconomyApiModule {}
