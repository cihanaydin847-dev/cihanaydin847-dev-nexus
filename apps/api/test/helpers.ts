import { randomBytes, randomInt } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import request from 'supertest'
import { TEST_DATABASE_URL, TEST_REDIS_URL } from './global-setup.js'

process.env.NODE_ENV = 'test'
process.env.DATABASE_URL = TEST_DATABASE_URL
process.env.REDIS_URL = TEST_REDIS_URL
process.env.JWT_ACCESS_SECRET = randomBytes(48).toString('base64url')
process.env.TRUST_PROXY = '1'
process.env.CORS_ORIGINS = 'http://localhost:8081'

const { createApp } = await import('../src/bootstrap.js')
const { PrismaService } = await import('../src/core/prisma.service.js')

export async function bootApp() {
  const app = await createApp()
  await app.init()
  return { app, prisma: app.get(PrismaService) }
}

/** Her test oyuncusu ayrı bir IP'den geliyormuş gibi davranır (IP tabanlı hız sınırı testleri bozmasın). */
export function randomIp() {
  return `10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`
}

export function api(app: INestApplication, ip = randomIp()) {
  const server = app.getHttpServer()
  const wrap = (r: request.Test) => r.set('X-Forwarded-For', ip)
  return {
    ip,
    get: (url: string, token?: string) => wrap(request(server).get(url)).set(token ? { Authorization: `Bearer ${token}` } : {}),
    post: (url: string, body?: object, token?: string) =>
      wrap(request(server).post(url)).set(token ? { Authorization: `Bearer ${token}` } : {}).send(body ?? {}),
    patch: (url: string, body?: object, token?: string) =>
      wrap(request(server).patch(url)).set(token ? { Authorization: `Bearer ${token}` } : {}).send(body ?? {}),
    del: (url: string, token?: string) => wrap(request(server).delete(url)).set(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

let n = 0
export function uniqueEmail(prefix = 'oyuncu') {
  return `${prefix}.${Date.now().toString(36)}${(n++).toString(36)}@test.hanedan`
}
export function uniqueName(prefix = 'Oyuncu') {
  return `${prefix}${Date.now().toString(36).slice(-5)}${(n++).toString(36)}`.slice(0, 20)
}

export const PASSWORD = 'GucluSifre42'

export async function registerUser(app: INestApplication, email = uniqueEmail()) {
  const c = api(app)
  const res = await c.post('/auth/register', { email, password: PASSWORD })
  if (res.status !== 201) throw new Error(`kayıt başarısız: ${res.status} ${JSON.stringify(res.body)}`)
  return { client: c, email, user: res.body.user, tokens: res.body.tokens as { accessToken: string; refreshToken: string } }
}

export async function registerCitizen(app: INestApplication, username = uniqueName()) {
  const u = await registerUser(app)
  const res = await u.client.post('/players/citizenship', { username, avatar: 1 }, u.tokens.accessToken)
  if (res.status !== 201) throw new Error(`vatandaşlık başarısız: ${res.status} ${JSON.stringify(res.body)}`)
  return { ...u, profile: res.body.profile }
}
