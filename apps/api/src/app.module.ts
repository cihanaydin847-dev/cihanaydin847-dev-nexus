import { Module } from '@nestjs/common'
import { APP_FILTER, APP_GUARD } from '@nestjs/core'
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler'
import { CoreModule } from './core/core.module.js'
import { RedisThrottlerStorage } from './core/throttler-redis.storage.js'
import { ENV, type Env } from './config/env.js'
import { AllExceptionsFilter } from './common/http-exception.filter.js'
import { AuthModule } from './auth/auth.module.js'
import { AuthGuard } from './auth/auth.guard.js'
import { PlayersModule } from './players/players.module.js'
import { EconomyApiModule } from './economy/economy-api.module.js'
import { SeasonsModule } from './seasons/seasons.module.js'
import { NotificationsModule } from './notifications/notifications.module.js'
import { WorldModule } from './world/world.module.js'
import { HomeModule } from './home/home.module.js'
import { HealthModule } from './health/health.module.js'
import { DynastiesModule } from './dynasties/dynasties.module.js'
import { CareersModule } from './careers/careers.module.js'
import { BankModule } from './bank/bank.module.js'
import { CompaniesModule } from './companies/companies.module.js'
import { ChatModule } from './chat/chat.module.js'
import { RealtimeModule } from './realtime/realtime.module.js'
import { MediaModule } from './media/media.module.js'
import { SportsModule } from './sports/sports.module.js'
import { PoliticsModule } from './politics/politics.module.js'

@Module({
  imports: [
    CoreModule,
    ThrottlerModule.forRootAsync({
      inject: [ENV, RedisThrottlerStorage],
      useFactory: (env: Env, storage: RedisThrottlerStorage) => ({
        throttlers: [{ name: 'default', ttl: 60_000, limit: env.RATE_LIMIT_PER_MINUTE }],
        storage,
      }),
    }),
    AuthModule,
    PlayersModule,
    EconomyApiModule,
    SeasonsModule,
    NotificationsModule,
    WorldModule,
    HomeModule,
    HealthModule,
    DynastiesModule,
    CareersModule,
    BankModule,
    CompaniesModule,
    ChatModule,
    RealtimeModule,
    MediaModule,
    SportsModule,
    PoliticsModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    // Sıra önemli: önce hız sınırı, sonra kimlik doğrulama ve rol denetimi
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AuthGuard },
  ],
})
export class AppModule {}
