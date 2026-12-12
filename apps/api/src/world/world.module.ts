import { Module } from '@nestjs/common'
import { WorldService } from './world.service.js'
import { WorldController } from './world.controller.js'

@Module({ providers: [WorldService], controllers: [WorldController], exports: [WorldService] })
export class WorldModule {}
