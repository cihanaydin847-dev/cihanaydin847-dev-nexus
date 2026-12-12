import { Injectable } from '@nestjs/common'
import { RedisService } from '../core/redis.service.js'
import { Errors } from '../common/app-exception.js'

// Kaba kuvvet koruması:
//  - aynı e-posta + aynı IP: 15 dakikada 5 hatalı deneme
//  - aynı e-posta (tüm IP'ler): 1 saatte 20 hatalı deneme
const PAIR_LIMIT = 5
const PAIR_WINDOW_S = 15 * 60
const EMAIL_LIMIT = 20
const EMAIL_WINDOW_S = 60 * 60

@Injectable()
export class LoginAttemptsService {
  constructor(private readonly redis: RedisService) {}

  private keys(email: string, ip: string | null) {
    return { pair: `login:fail:${email}:${ip ?? '-'}`, email: `login:fail:${email}` }
  }

  async assertAllowed(email: string, ip: string | null) {
    const k = this.keys(email, ip)
    const [pair, all] = await this.redis.mget(k.pair, k.email)
    if (Number(pair ?? 0) >= PAIR_LIMIT) {
      const ttl = await this.redis.ttl(k.pair)
      throw Errors.tooMany(`Çok fazla hatalı giriş denemesi. ${Math.max(Math.ceil(ttl / 60), 1)} dakika sonra tekrar deneyin.`)
    }
    if (Number(all ?? 0) >= EMAIL_LIMIT) {
      throw Errors.tooMany('Bu hesap için çok fazla hatalı giriş denemesi yapıldı. Lütfen daha sonra tekrar deneyin.')
    }
  }

  async recordFailure(email: string, ip: string | null) {
    const k = this.keys(email, ip)
    await this.redis
      .multi()
      .incr(k.pair)
      .expire(k.pair, PAIR_WINDOW_S, 'NX')
      .incr(k.email)
      .expire(k.email, EMAIL_WINDOW_S, 'NX')
      .exec()
  }

  async reset(email: string, ip: string | null) {
    await this.redis.del(this.keys(email, ip).pair)
  }
}
