import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common'
import { RedisService } from '../core/redis.service.js'
import { ENV, type Env } from '../config/env.js'
import { ElectionsService } from './elections.service.js'
import { ParliamentService } from './parliament.service.js'
import { GovernmentService } from './government.service.js'

/**
 * Siyaset zamanlayıcısı (dakikada bir, Redis kilidiyle tek sunucuda): sezon seçimlerini oluşturur, oy verme süresi
 * dolan seçimleri sayar, süresi dolan meclis oylamalarını karara bağlar, süresi dolan ihaleleri sonuçlandırır.
 */
@Injectable()
export class PoliticsSchedulerService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('Siyaset')
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly redis: RedisService,
    private readonly elections: ElectionsService,
    private readonly parliament: ParliamentService,
    private readonly government: GovernmentService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  async onApplicationBootstrap() {
    if (this.env.NODE_ENV === 'test') return
    await this.elections.ensureElections().catch((e) => this.log.error(`seçim takvimi oluşturulamadı: ${String(e)}`))
    this.timer = setInterval(() => void this.tick(), 60_000)
    this.timer.unref()
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer)
  }

  async tick() {
    try {
      const got = await this.redis.set('hanedan:lock:politics', '1', 'PX', 55_000, 'NX')
      if (got !== 'OK') return
      const created = await this.elections.ensureElections()
      const counted = await this.elections.countDue()
      const laws = await this.parliament.resolveDue()
      const tenders = await this.government.closeDueTenders()
      if (created || counted || laws || tenders) this.log.log(`yeni seçim: ${created}, sayılan: ${counted}, karara bağlanan kanun: ${laws}, ihale: ${tenders}`)
    } catch (e) {
      this.log.error(`zamanlayıcı hatası: ${String(e)}`)
    }
  }
}
