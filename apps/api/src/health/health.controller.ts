import { Controller, Get, HttpStatus, Res } from '@nestjs/common'
import { SkipThrottle } from '@nestjs/throttler'
import type { Response } from 'express'
import { Public } from '../common/decorators.js'
import { PrismaService } from '../core/prisma.service.js'
import { RedisService } from '../core/redis.service.js'
import { LedgerService } from '../economy/ledger.service.js'

const started = Date.now()

@Controller('health')
export class HealthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly ledger: LedgerService,
  ) {}

  /** Sunucu, veritabanı, Redis ve defter tutarlılığı durumu. */
  @Public()
  @SkipThrottle()
  @Get()
  async health(@Res({ passthrough: true }) res: Response) {
    const check = async (fn: () => Promise<unknown>) => {
      try {
        await fn()
        return 'ok' as const
      } catch {
        return 'down' as const
      }
    }
    const [database, redis] = await Promise.all([check(() => this.prisma.$queryRaw`SELECT 1`), check(() => this.redis.ping())])
    const ledger = database === 'ok' ? await this.ledger.health().then((h) => (h.ok ? 'ok' : 'inconsistent')).catch(() => 'down') : 'down'
    const status = database === 'ok' && redis === 'ok' && ledger === 'ok' ? 'ok' : 'degraded'
    if (status !== 'ok') res.status(HttpStatus.SERVICE_UNAVAILABLE)
    return { status, database, redis, ledger, uptimeSeconds: Math.floor((Date.now() - started) / 1000) }
  }
}
