import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common'
import pg from 'pg'
import { ENV, type Env } from '../config/env.js'

export const RT_CHANNEL = 'hanedan_rt'
export type RtPayload = Record<string, unknown> & { t: string }

/**
 * Postgres LISTEN bağlantısı. Tetikleyiciler pg_notify ile yalnızca COMMIT sonrası bildirim gönderir;
 * böylece geri alınan işlemler hiçbir canlı olay yaymaz. Her API sunucusu kendi bağlantısıyla dinler
 * ve olayı yalnızca kendisine bağlı soketlere iletir (çok sunuculu kurulumda da tekrar olmaz).
 */
@Injectable()
export class PgListenerService implements OnModuleDestroy {
  private readonly log = new Logger('PgListener')
  private client: pg.Client | null = null
  private handler: ((p: RtPayload) => void) | null = null
  private stopped = false
  private retry: NodeJS.Timeout | null = null

  constructor(@Inject(ENV) private readonly env: Env) {}

  async start(handler: (p: RtPayload) => void) {
    this.handler = handler
    await this.connect()
  }

  private async connect() {
    if (this.stopped) return
    const c = new pg.Client({ connectionString: this.env.DATABASE_URL })
    c.on('notification', (msg) => {
      if (msg.channel !== RT_CHANNEL || !msg.payload) return
      try {
        this.handler?.(JSON.parse(msg.payload) as RtPayload)
      } catch (e) {
        this.log.warn(`Geçersiz olay yükü: ${(e as Error).message}`)
      }
    })
    c.on('error', (e) => {
      this.log.error(`Dinleyici bağlantısı koptu: ${e.message}`)
      this.scheduleReconnect()
    })
    c.on('end', () => this.scheduleReconnect())
    try {
      await c.connect()
      await c.query(`LISTEN ${RT_CHANNEL}`)
      this.client = c
    } catch (e) {
      this.log.error(`Dinleyici bağlanamadı: ${(e as Error).message}`)
      this.scheduleReconnect()
    }
  }

  private scheduleReconnect() {
    if (this.stopped || this.retry) return
    this.client?.removeAllListeners()
    this.client = null
    this.retry = setTimeout(() => {
      this.retry = null
      void this.connect()
    }, 2000)
  }

  get connected() {
    return !!this.client
  }

  async onModuleDestroy() {
    this.stopped = true
    if (this.retry) clearTimeout(this.retry)
    const c = this.client
    this.client = null
    c?.removeAllListeners()
    await c?.end().catch(() => {})
  }
}
