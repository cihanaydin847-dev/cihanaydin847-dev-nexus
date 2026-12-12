import type { INestApplication } from '@nestjs/common'
import { STARTING_GRANT } from '@hanedan/shared'
import { bootApp, registerCitizen, registerUser, uniqueName } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'

let app: INestApplication
let prisma: PrismaService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
})
afterAll(async () => {
  await app.close()
})

async function ledgerHealth() {
  const [r] = await prisma.$queryRaw<Array<{ total: string; m: number; u: number }>>`
    SELECT total_balance::text AS total, mismatched_accounts::int AS m, unbalanced_transactions::int AS u FROM ledger_health`
  return r!
}

describe('Vatandaşlık', () => {
  it('vatandaş olmadan ana sayfa açılmaz', async () => {
    const u = await registerUser(app)
    const res = await u.client.get('/home', u.tokens.accessToken)
    expect(res.status).toBe(409)
    expect(res.body.error.code).toBe('NO_PROFILE')
    const me = await u.client.get('/players/me', u.tokens.accessToken)
    expect(me.body.profile).toBeNull()
  })

  it('vatandaşlık: profil, hesap, eşit başlangıç sermayesi, bildirim ve dünya gündemi tek işlemde oluşur', async () => {
    const u = await registerUser(app)
    const username = uniqueName('Şehzade')
    const res = await u.client.post('/players/citizenship', { username, avatar: 4, bio: 'Merhaba dünya' }, u.tokens.accessToken)
    expect(res.status).toBe(201)
    const p = res.body.profile
    expect(p.username).toBe(username)
    expect(p.citizenStatus).toBe('CITIZEN')
    expect(p.prestige).toBe(0)
    expect(p.reputation).toBe(0)
    expect(p.loyalty).toBe(50)
    expect(p.dynasty).toBeNull() // başlangıçta hanedan, şirket veya makam verilmez
    expect(p.occupation).toBeNull()

    const home = await u.client.get('/home', u.tokens.accessToken)
    expect(home.status).toBe(200)
    expect(home.body.account.balance).toBe(String(STARTING_GRANT))
    expect(home.body.account.number).toMatch(/^HN\d{10}$/)
    expect(home.body.recentTransactions).toHaveLength(1)
    expect(home.body.recentTransactions[0]).toMatchObject({ type: 'STARTING_GRANT', amount: String(STARTING_GRANT), counterparty: 'Hazine' })
    expect(home.body.notifications[0].kind).toBe('welcome')
    expect(home.body.unreadNotifications).toBe(1)
    expect(home.body.agenda.some((e: { kind: string; actor: { id: string } }) => e.kind === 'citizen.joined' && e.actor.id === p.id)).toBe(true)
    expect(home.body.season.number).toBe(1)
    expect(home.body.season.phase.id).toBe('kurulus')
    expect(home.body.tasks.find((t: { id: string }) => t.id === 'bio').done).toBe(true)
    expect(home.body.tasks.find((t: { id: string }) => t.id === 'dynasty')).toMatchObject({ done: false, lockedUntilPhase: null, route: '/hanedan' })
    expect(await ledgerHealth()).toEqual({ total: '0', m: 0, u: 0 })
  })

  it('her vatandaş aynı tutarla başlar ve istemci bakiye/prestij gönderemez', async () => {
    const u = await registerUser(app)
    const res = await u.client.post(
      '/players/citizenship',
      { username: uniqueName(), avatar: 0, prestige: 99999, reputation: 500, balance: '999999999', citizenNo: 1 },
      u.tokens.accessToken,
    )
    expect(res.status).toBe(201)
    expect(res.body.profile.prestige).toBe(0)
    expect(res.body.profile.reputation).toBe(0)
    const acc = await u.client.get('/economy/account', u.tokens.accessToken)
    expect(acc.body.balance).toBe(String(STARTING_GRANT))
  })

  it('ikinci vatandaşlık reddedilir; başlangıç sermayesi iki kez verilmez', async () => {
    const c = await registerCitizen(app)
    const again = await c.client.post('/players/citizenship', { username: uniqueName(), avatar: 2 }, c.tokens.accessToken)
    expect(again.status).toBe(409)
    expect(again.body.error.code).toBe('ALREADY_CITIZEN')
    const acc = await c.client.get('/economy/account', c.tokens.accessToken)
    expect(acc.body.balance).toBe(String(STARTING_GRANT))
  })

  it('aynı anda gönderilen 5 vatandaşlık isteğinden yalnızca biri başarılı olur', async () => {
    const u = await registerUser(app)
    const results = await Promise.all(
      Array.from({ length: 5 }, () => u.client.post('/players/citizenship', { username: uniqueName('Yaris'), avatar: 1 }, u.tokens.accessToken)),
    )
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409)).toHaveLength(4)
    const profile = await prisma.playerProfile.findUnique({ where: { userId: u.user.id } })
    const grants = await prisma.ledgerTransaction.count({ where: { idempotencyKey: `starting-grant:${profile!.id}` } })
    expect(grants).toBe(1)
    expect((await u.client.get('/economy/account', u.tokens.accessToken)).body.balance).toBe(String(STARTING_GRANT))
    expect(await ledgerHealth()).toEqual({ total: '0', m: 0, u: 0 })
  })

  it('oyuncu adı benzersizdir: büyük/küçük harf ve ı/i farkı aynı ad sayılır', async () => {
    const base = uniqueName('Ilgaz').slice(0, 15)
    await registerCitizen(app, base)
    for (const variant of [base.toUpperCase(), base.toLocaleLowerCase('tr-TR'), base.replace('I', 'İ')]) {
      const u = await registerUser(app)
      const res = await u.client.post('/players/citizenship', { username: variant, avatar: 1 }, u.tokens.accessToken)
      expect(res.status, variant).toBe(409)
      expect(res.body.error.code).toBe('USERNAME_TAKEN')
    }
    const check = await (await registerUser(app)).client.get(`/players/username-available?username=${encodeURIComponent(base.toLowerCase())}`)
    expect(check.status).toBe(401) // yalnızca giriş yapmış kullanıcılar sorgulayabilir
  })

  it('sisteme ayrılmış adlar ve geçersiz adlar kullanılamaz', async () => {
    const u = await registerUser(app)
    const reserved = await u.client.post('/players/citizenship', { username: 'Hazine', avatar: 1 }, u.tokens.accessToken)
    expect(reserved.status).toBe(409)
    expect(reserved.body.error.code).toBe('USERNAME_RESERVED')
    const avail = await u.client.get('/players/username-available?username=Admin', u.tokens.accessToken)
    expect(avail.body.available).toBe(false)
    const bad = await u.client.post('/players/citizenship', { username: "a'; DROP TABLE users;--", avatar: 1 }, u.tokens.accessToken)
    expect(bad.status).toBe(400)
    const avatar = await u.client.post('/players/citizenship', { username: uniqueName(), avatar: 99 }, u.tokens.accessToken)
    expect(avatar.status).toBe(400)
    expect(await prisma.user.count()).toBeGreaterThan(0) // tablo yerinde
  })

  it('vatandaşlık numaraları boşluksuz artar (başarısız deneme numara tüketmez)', async () => {
    const taken = uniqueName('Dolu')
    const a = await registerCitizen(app, taken)
    const u = await registerUser(app)
    expect((await u.client.post('/players/citizenship', { username: taken, avatar: 1 }, u.tokens.accessToken)).status).toBe(409)
    const b = await registerCitizen(app)
    expect(b.profile.citizenNo).toBe(a.profile.citizenNo + 1)
  })
})

describe('Profil', () => {
  it('biyografi ve arma güncellenir; doğrulama kuralları uygulanır', async () => {
    const c = await registerCitizen(app)
    const ok = await c.client.patch('/players/me', { bio: '<b>Kuruluş</b> çağının tüccarı', avatar: 7 }, c.tokens.accessToken)
    expect(ok.status).toBe(200)
    expect(ok.body.bio).toBe('<b>Kuruluş</b> çağının tüccarı') // metin olarak saklanır; arayüz HTML işlemez
    expect(ok.body.avatar).toBe(7)
    expect((await c.client.patch('/players/me', { bio: 'x'.repeat(281) }, c.tokens.accessToken)).status).toBe(400)
    expect((await c.client.patch('/players/me', {}, c.tokens.accessToken)).status).toBe(400)
    const home = await c.client.get('/home', c.tokens.accessToken)
    expect(home.body.tasks.find((t: { id: string }) => t.id === 'bio').done).toBe(true)
  })

  it('başka oyuncunun profili e-posta olmadan görüntülenir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const res = await b.client.get(`/players/${a.profile.id}`, b.tokens.accessToken)
    expect(res.status).toBe(200)
    expect(res.body.username).toBe(a.profile.username)
    expect(JSON.stringify(res.body)).not.toContain(a.email)
    expect((await b.client.get('/players/00000000-0000-0000-0000-000000000000', b.tokens.accessToken)).status).toBe(404)
    expect((await b.client.get('/players/gecersiz', b.tokens.accessToken)).status).toBe(400)
  })
})

describe('Bildirimler, gündem, sezon', () => {
  it('bildirim okundu işaretlenir; başkasının bildirimi işaretlenemez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const list = await a.client.get('/notifications', a.tokens.accessToken)
    expect(list.body.unread).toBe(1)
    const id = list.body.items[0].id
    expect((await b.client.post(`/notifications/${id}/read`, {}, b.tokens.accessToken)).status).toBe(404)
    expect((await a.client.post(`/notifications/${id}/read`, {}, a.tokens.accessToken)).status).toBe(204)
    expect((await a.client.get('/notifications', a.tokens.accessToken)).body.unread).toBe(0)
    expect((await b.client.post('/notifications/read-all', {}, b.tokens.accessToken)).body.updated).toBe(1)
  })

  it('dünya istatistikleri gerçek sayıları verir; sezon tektir ve 30 gündür', async () => {
    const c = await registerCitizen(app)
    const stats = await c.client.get('/world/stats', c.tokens.accessToken)
    expect(stats.body.citizens).toBe(await prisma.playerProfile.count())
    expect(stats.body.dynasties).toBe(await prisma.dynasty.count({ where: { status: 'ACTIVE' } }))
    const s = await c.client.get('/seasons/current', c.tokens.accessToken)
    expect(new Date(s.body.endsAt).getTime() - new Date(s.body.startsAt).getTime()).toBe(30 * 86_400_000)
    expect(await prisma.season.count({ where: { status: 'ACTIVE' } })).toBe(1)
  })

  it('hesap dökümü sayfalanır', async () => {
    const c = await registerCitizen(app)
    const tx = await c.client.get('/economy/transactions?limit=10', c.tokens.accessToken)
    expect(tx.status).toBe(200)
    expect(tx.body).toHaveLength(1)
    const next = await c.client.get(`/economy/transactions?limit=10&before=${tx.body[0].id}`, c.tokens.accessToken)
    expect(next.body).toHaveLength(0)
    expect((await c.client.get('/economy/transactions?limit=1000', c.tokens.accessToken)).status).toBe(400)
  })
})
