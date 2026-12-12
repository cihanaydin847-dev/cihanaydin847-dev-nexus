import { Global, Module } from '@nestjs/common'
import { ENV, loadEnv } from '../config/env.js'
import { PrismaService } from './prisma.service.js'
import { RedisService } from './redis.service.js'
import { AuditService } from './audit.service.js'
import { SystemEventsService } from './system-events.service.js'
import { RedisThrottlerStorage } from './throttler-redis.storage.js'
import { PresenceService } from './presence.service.js'

@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: loadEnv },
    PrismaService,
    RedisService,
    AuditService,
    SystemEventsService,
    RedisThrottlerStorage,
    PresenceService,
  ],
  exports: [ENV, PrismaService, RedisService, AuditService, SystemEventsService, RedisThrottlerStorage, PresenceService],
})
export class CoreModule {}
