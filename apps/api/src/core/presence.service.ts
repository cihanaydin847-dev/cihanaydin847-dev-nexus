import { Injectable, Logger } from '@nestjs/common'
import { PrismaService } from './prisma.service.js'
import { RedisService } from './redis.service.js'

/** Bir soket bağlantısı bu kadar süre yenilenmezse kopmuş sayılır */
export const PRESENCE_TTL_MS = 60_000

const PLAYERS = 'presence:players'
const sockets = (playerId: string) => `presence:sockets:${playerId}`

/**
 * Çevrimiçi durumu (Redis). Her oyuncunun açık soketleri ayrı bir sıralı kümede, son geçerlilik zamanıyla tutulur;
 * sunucu çökse bile süresi dolan kayıtlar süpürücüyle temizlenir. Durum değişimleri pg_notify ile bütün sunuculara yayılır.
 */
@Injectable()
export class PresenceService {
  private readonly log = new Logger('Presence')
  constructor(
    private readonly redis: RedisService,
    private readonly prisma: PrismaService,
  ) {}

  async connect(playerId: string, socketId: string) {
    const now = Date.now()
    const exp = now + PRESENCE_TTL_MS
    const before = await this.redis.zscore(PLAYERS, playerId)
    await this.redis.multi().zadd(sockets(playerId), exp, socketId).pexpire(sockets(playerId), PRESENCE_TTL_MS * 2).zadd(PLAYERS, 'GT', exp, playerId).exec()
    if (!before || Number(before) <= now) await this.publish(playerId, true)
  }

  /** Bu sunucudaki açık soketlerin süresini uzatır */
  async heartbeat(entries: Array<{ playerId: string; socketId: string }>) {
    if (!entries.length) return
    const exp = Date.now() + PRESENCE_TTL_MS
    const m = this.redis.multi()
    for (const e of entries) m.zadd(sockets(e.playerId), exp, e.socketId).pexpire(sockets(e.playerId), PRESENCE_TTL_MS * 2).zadd(PLAYERS, 'GT', exp, e.playerId)
    await m.exec()
  }

  async disconnect(playerId: string, socketId: string) {
    await this.redis.zrem(sockets(playerId), socketId)
    await this.settle(playerId)
  }

  /** Oyuncunun canlı soketi kalmadıysa çevrimdışı yapar */
  private async settle(playerId: string) {
    const now = Date.now()
    await this.redis.zremrangebyscore(sockets(playerId), '-inf', now)
    const live = await this.redis.zrange(sockets(playerId), -1, -1, 'WITHSCORES')
    if (live.length) {
      await this.redis.zadd(PLAYERS, live[1]!, playerId)
      return
    }
    const removed = await this.redis.zrem(PLAYERS, playerId)
    if (removed) await this.publish(playerId, false)
  }

  /** Süresi dolmuş (kopmuş) bağlantıları temizler */
  async sweep() {
    const stale = await this.redis.zrangebyscore(PLAYERS, '-inf', Date.now())
    for (const p of stale) await this.settle(p)
    return stale.length
  }

  async isOnline(playerIds: string[]): Promise<Set<string>> {
    if (!playerIds.length) return new Set()
    const scores = await this.redis.zmscore(PLAYERS, ...playerIds)
    const now = Date.now()
    return new Set(playerIds.filter((_, i) => scores[i] != null && Number(scores[i]) > now))
  }

  count() {
    return this.redis.zcount(PLAYERS, `(${Date.now()}`, '+inf')
  }

  private async publish(playerId: string, online: boolean) {
    try {
      const payload = JSON.stringify({ t: 'presence', p: playerId, on: online })
      await this.prisma.$executeRaw`SELECT pg_notify('hanedan_rt', ${payload})`
    } catch (e) {
      this.log.warn(`Çevrimiçi durumu yayınlanamadı: ${(e as Error).message}`)
    }
  }
}
