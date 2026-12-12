import { createHmac } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { PASSWORD, api, bootApp, registerUser, uniqueEmail } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'

let app: INestApplication
let prisma: PrismaService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
})
afterAll(async () => {
  await app.close()
})

function b64url(o: object) {
  return Buffer.from(JSON.stringify(o)).toString('base64url')
}

describe('Kayıt', () => {
  it('kayıt olur, e-postayı küçük harfe çevirir, şifreyi argon2id ile saklar', async () => {
    const email = uniqueEmail('Buyuk').replace('buyuk', 'BUYUK')
    const res = await api(app).post('/auth/register', { email: `  ${email.toUpperCase()} `, password: PASSWORD })
    expect(res.status).toBe(201)
    expect(res.body.user.email).toBe(email.toLowerCase())
    expect(res.body.user.role).toBe('PLAYER')
    expect(res.body.tokens.accessToken).toBeTruthy()
    expect(res.body.tokens.refreshToken).toHaveLength(43)
    expect(JSON.stringify(res.body)).not.toContain(PASSWORD)
    const u = await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
    expect(u!.passwordHash.startsWith('$argon2id$')).toBe(true)
    // Yenileme token'ı düz metin olarak saklanmaz
    const s = await prisma.session.findFirst({ where: { userId: u!.id } })
    expect(s!.tokenHash).not.toBe(res.body.tokens.refreshToken)
    expect(s!.tokenHash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('aynı e-postayla ikinci kayıt reddedilir', async () => {
    const { email } = await registerUser(app)
    const res = await api(app).post('/auth/register', { email, password: PASSWORD })
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('EMAIL_TAKEN')
  })

  it('zayıf şifre ve geçersiz e-posta alan bazlı Türkçe hatayla reddedilir', async () => {
    const weak = await api(app).post('/auth/register', { email: uniqueEmail(), password: 'sadeceharf' })
    expect(weak.status).toBe(400)
    expect(weak.body.error.code).toBe('VALIDATION')
    expect(weak.body.error.fields.password).toMatch(/rakam/)
    const bad = await api(app).post('/auth/register', { email: "x' OR 1=1 --", password: PASSWORD })
    expect(bad.status).toBe(400)
    expect(bad.body.error.fields.email).toBeTruthy()
  })

  it('istemci kayıt sırasında rol veremez', async () => {
    const email = uniqueEmail()
    const res = await api(app).post('/auth/register', { email, password: PASSWORD, role: 'SUPERADMIN' })
    expect(res.status).toBe(201)
    expect(res.body.user.role).toBe('PLAYER')
  })

  it('bozuk JSON anlaşılır hata döner', async () => {
    const res = await api(app)
      .post('/auth/login')
      .set('Content-Type', 'application/json')
      .send('{"email": bozuk')
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('BAD_JSON')
  })
})

describe('Giriş', () => {
  it('doğru bilgilerle giriş yapar, yanlış şifrede 401 verir', async () => {
    const { email } = await registerUser(app)
    const ok = await api(app).post('/auth/login', { email, password: PASSWORD })
    expect(ok.status).toBe(200)
    expect(ok.body.tokens.accessToken).toBeTruthy()
    const bad = await api(app).post('/auth/login', { email, password: 'YanlisSifre1' })
    expect(bad.status).toBe(401)
    expect(bad.body.error.code).toBe('INVALID_CREDENTIALS')
    const none = await api(app).post('/auth/login', { email: uniqueEmail('yok'), password: PASSWORD })
    expect(none.status).toBe(401)
    expect(none.body.error.message).toBe(bad.body.error.message) // hesap var/yok bilgisi sızdırılmaz
  })

  it('aynı IP + e-postadan 5 hatalı denemeden sonra doğru şifre de geçici olarak reddedilir', async () => {
    const { email } = await registerUser(app)
    const c = api(app)
    for (let i = 0; i < 5; i++) expect((await c.post('/auth/login', { email, password: 'YanlisSifre1' })).status).toBe(401)
    const locked = await c.post('/auth/login', { email, password: PASSWORD })
    expect(locked.status).toBe(429)
    expect(locked.body.error.message).toMatch(/dakika/)
    // Başka bir IP'den giriş etkilenmez (kurbanın hesabı tamamen kilitlenmez)
    expect((await api(app).post('/auth/login', { email, password: PASSWORD })).status).toBe(200)
    const audit = await prisma.auditLog.count({ where: { action: 'auth.login_failed', meta: { path: ['email'], equals: email } } })
    expect(audit).toBe(5)
  })

  it('uzaklaştırılmış hesap giriş yapamaz ve mevcut token ile işlem yapamaz', async () => {
    const u = await registerUser(app)
    await prisma.user.update({ where: { id: u.user.id }, data: { status: 'BANNED' } })
    expect((await api(app).post('/auth/login', { email: u.email, password: PASSWORD })).status).toBe(403)
    const me = await u.client.get('/players/me', u.tokens.accessToken)
    expect(me.status).toBe(403)
    expect(me.body.error.message).toMatch(/uzaklaştırılmış/)
  })
})

describe('Erişim token\'ı', () => {
  it('token olmadan, bozuk token ile ve sahte imzayla korumalı uçlara erişilemez', async () => {
    const c = api(app)
    expect((await c.get('/players/me')).status).toBe(401)
    expect((await c.get('/players/me', 'bozuk.token.degeri')).status).toBe(401)
    const u = await registerUser(app)
    const [h, p] = u.tokens.accessToken.split('.')
    const forged = `${h}.${p}.${createHmac('sha256', 'baska-bir-anahtar').update(`${h}.${p}`).digest('base64url')}`
    expect((await c.get('/players/me', forged)).status).toBe(401)
    // "alg: none" saldırısı
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString())
    const none = `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ ...payload, role: 'SUPERADMIN' })}.`
    expect((await c.get('/players/me', none)).status).toBe(401)
  })

  it('rol token içinden değil veritabanından okunur', async () => {
    const u = await registerUser(app)
    const me1 = await u.client.get('/players/me', u.tokens.accessToken)
    expect(me1.body.user.role).toBe('PLAYER')
    await prisma.user.update({ where: { id: u.user.id }, data: { role: 'MODERATOR' } })
    const me2 = await u.client.get('/players/me', u.tokens.accessToken)
    expect(me2.body.user.role).toBe('MODERATOR')
  })
})

describe('Yenileme token\'ı ve oturumlar', () => {
  it('yenileme token\'ı döner; eski token tekrar kullanılırsa tüm oturum ailesi iptal edilir', async () => {
    const u = await registerUser(app)
    const r1 = await u.client.post('/auth/refresh', { refreshToken: u.tokens.refreshToken })
    expect(r1.status).toBe(200)
    expect(r1.body.refreshToken).not.toBe(u.tokens.refreshToken)
    expect((await u.client.get('/players/me', r1.body.accessToken)).status).toBe(200)

    // Çalınmış eski token ile deneme
    const reuse = await u.client.post('/auth/refresh', { refreshToken: u.tokens.refreshToken })
    expect(reuse.status).toBe(401)
    expect(reuse.body.error.code).toBe('TOKEN_REUSED')
    // Yeni (meşru görünen) token da artık geçersiz, erişim token'ı da
    expect((await u.client.post('/auth/refresh', { refreshToken: r1.body.refreshToken })).status).toBe(401)
    expect((await u.client.get('/players/me', r1.body.accessToken)).status).toBe(401)
    expect(await prisma.auditLog.count({ where: { action: 'auth.refresh_reuse_detected', actorUserId: u.user.id } })).toBe(1)
  })

  it('eşzamanlı iki yenileme isteğinden yalnızca biri yeni token alır', async () => {
    const u = await registerUser(app)
    const [a, b] = await Promise.all([
      u.client.post('/auth/refresh', { refreshToken: u.tokens.refreshToken }),
      u.client.post('/auth/refresh', { refreshToken: u.tokens.refreshToken }),
    ])
    expect([a.status, b.status].filter((s) => s === 200)).toHaveLength(1)
  })

  it('çıkış yapınca erişim token\'ı da anında geçersiz olur', async () => {
    const u = await registerUser(app)
    expect((await u.client.post('/auth/logout', {}, u.tokens.accessToken)).status).toBe(204)
    expect((await u.client.get('/players/me', u.tokens.accessToken)).status).toBe(401)
    expect((await u.client.post('/auth/refresh', { refreshToken: u.tokens.refreshToken })).status).toBe(401)
  })

  it('oturumlar listelenir, başka bir cihazın oturumu kapatılabilir, tümünden çıkış yapılabilir', async () => {
    const u = await registerUser(app)
    const second = await api(app).post('/auth/login', { email: u.email, password: PASSWORD })
    const list = await u.client.get('/auth/sessions', u.tokens.accessToken)
    expect(list.status).toBe(200)
    expect(list.body).toHaveLength(2)
    const otherSession = list.body.find((s: { current: boolean }) => !s.current)
    expect(otherSession).toBeTruthy()
    expect((await u.client.del(`/auth/sessions/${otherSession.id}`, u.tokens.accessToken)).status).toBe(204)
    expect((await api(app).get('/players/me', second.body.tokens.accessToken)).status).toBe(401)
    expect((await u.client.get('/players/me', u.tokens.accessToken)).status).toBe(200)

    await api(app).post('/auth/login', { email: u.email, password: PASSWORD })
    const all = await u.client.post('/auth/logout-all', {}, u.tokens.accessToken)
    expect(all.body.revoked).toBeGreaterThanOrEqual(2)
    expect((await u.client.get('/players/me', u.tokens.accessToken)).status).toBe(401)
  })

  it('başkasının oturumu kapatılamaz', async () => {
    const a = await registerUser(app)
    const b = await registerUser(app)
    const bs = await b.client.get('/auth/sessions', b.tokens.accessToken)
    const res = await a.client.del(`/auth/sessions/${bs.body[0].id}`, a.tokens.accessToken)
    expect(res.status).toBe(404)
    expect((await b.client.get('/players/me', b.tokens.accessToken)).status).toBe(200)
  })
})

describe('Hız sınırı ve güvenlik başlıkları', () => {
  it('aynı IP dakikada 10\'dan fazla kayıt denemesi yapamaz', async () => {
    const c = api(app)
    const statuses: number[] = []
    for (let i = 0; i < 12; i++) statuses.push((await c.post('/auth/register', { email: uniqueEmail('rl'), password: PASSWORD })).status)
    expect(statuses.slice(0, 10).every((s) => s === 201)).toBe(true)
    expect(statuses[10]).toBe(429)
  })

  it('güvenlik başlıkları ve istek kimliği eklenir; izinsiz köken CORS almaz', async () => {
    const res = await api(app).get('/health').set('Origin', 'https://kotu-site.example')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['x-powered-by']).toBeUndefined()
    expect(res.headers['x-request-id']).toBeTruthy()
    expect(res.headers['access-control-allow-origin']).toBeUndefined()
    const ok = await api(app).get('/health').set('Origin', 'http://localhost:8081')
    expect(ok.headers['access-control-allow-origin']).toBe('http://localhost:8081')
  })

  it('büyük gövde reddedilir', async () => {
    const res = await api(app).post('/auth/login', { email: uniqueEmail(), password: 'x'.repeat(70_000) })
    expect(res.status).toBe(413)
  })
})
