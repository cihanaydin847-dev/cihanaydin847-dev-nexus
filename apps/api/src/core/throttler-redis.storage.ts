import { Injectable } from '@nestjs/common'
import type { ThrottlerStorage } from '@nestjs/throttler'
import { RedisService } from './redis.service.js'

// Sabit pencereli sayaç + blok anahtarı; tek bir Lua betiğiyle atomik çalışır.
// Birden fazla API sunucusu aynı Redis'i paylaştığında sınır ortak uygulanır.
const SCRIPT = `
local hits = redis.call('INCR', KEYS[1])
if hits == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end
local ttl = redis.call('PTTL', KEYS[1])
local blocked = redis.call('PTTL', KEYS[2])
if blocked <= 0 and hits > tonumber(ARGV[2]) then
  redis.call('SET', KEYS[2], '1', 'PX', ARGV[3])
  blocked = tonumber(ARGV[3])
end
return {hits, ttl, blocked}
`

@Injectable()
export class RedisThrottlerStorage implements ThrottlerStorage {
  constructor(private readonly redis: RedisService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, throttlerName: string) {
    const k = `rl:${throttlerName}:${key}`
    const [hits, ttlMs, blockedMs] = (await this.redis.eval(SCRIPT, 2, k, `${k}:block`, ttl, limit, blockDuration || ttl)) as [number, number, number]
    const isBlocked = blockedMs > 0
    return {
      totalHits: hits,
      timeToExpire: Math.max(Math.ceil(ttlMs / 1000), 0),
      isBlocked,
      timeToBlockExpire: isBlocked ? Math.ceil(blockedMs / 1000) : 0,
    }
  }
}
