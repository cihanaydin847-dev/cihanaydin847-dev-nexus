import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import { Redis } from 'ioredis'
import { ENV, type Env } from '../config/env.js'

@Injectable()
export class RedisService extends Redis implements OnModuleDestroy {
  private readonly log = new Logger('Redis')

  constructor(@Inject(ENV) env: Env) {
    super(env.REDIS_URL, { maxRetriesPerRequest: 2, enableOfflineQueue: true, lazyConnect: false })
    this.on('error', (e) => this.log.error(`Redis bağlantı hatası: ${e.message}`))
  }

  async onModuleDestroy() {
    await this.quit().catch(() => this.disconnect())
  }
}
