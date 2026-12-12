import { Module } from '@nestjs/common'
import { LedgerModule } from '../economy/economy.module.js'
import { HealthController } from './health.controller.js'

@Module({ imports: [LedgerModule], controllers: [HealthController] })
export class HealthModule {}
