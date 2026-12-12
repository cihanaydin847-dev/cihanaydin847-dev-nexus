// Gerçek zamanlı sistem: Socket.IO kimlik doğrulama, çevrimiçi durumu, sohbet (genel/özel/hanedan), engelleme,
// şikâyet, canlı bildirim ve olaylar, yeniden bağlanınca kaçırılanları alma, oturum kapanınca bağlantının kesilmesi.
import { randomUUID } from 'node:crypto'
import type { AddressInfo } from 'node:net'
import type { INestApplication } from '@nestjs/common'
import { io, type Socket } from 'socket.io-client'
import { CHAT_RATE_MAX, CHAT_REPORT_HIDE_THRESHOLD } from '@hanedan/shared'
import { bootApp, randomIp, registerCitizen, registerUser } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { PresenceService } from '../src/core/presence.service.js'
import { RedisService } from '../src/core/redis.service.js'

let app: INestApplication
let prisma: PrismaService
let url: string
const sockets: Socket[] = []

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  await app.listen(0, '127.0.0.1')
  url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`
})
afterEach(async () => {
  for (const s of sockets.splice(0)) s.disconnect()
  await app.get(RedisService).del(...(await app.get(RedisService).keys('chat:rate:*')), 'chat:rate:none')
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const cid = () => randomUUID().replace(/-/g, '')

function open(token: string | undefined) {
  const s = io(url, { path: '/socket.io', transports: ['websocket'], auth: token ? { token } : {}, forceNew: true, reconnection: false, extraHeaders: { 'x-forwarded-for': randomIp() } })
  sockets.push(s)
  return s
}
function connect(c: Citizen) {
  const s = open(tok(c))
  return new Promise<Socket>((resolve, reject) => {
    s.once('connect', () => resolve(s))
    s.once('connect_error', (e) => reject(e))
  })
}
function rejected(token: string | undefined) {
  const s = open(token)
  return new Promise<string>((resolve) => {
    s.once('connect', () => resolve('CONNECTED'))
    s.once('connect_error', (e) => resolve(e.message))
  })
}
function waitFor<T = any>(s: Socket, event: string, pred: (p: T) => boolean = () => true, ms = 5000) {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => {
      s.off(event, h)
      reject(new Error(`olay gelmedi: ${event}`))
    }, ms)
    const h = (p: T) => {
      if (!pred(p)) return
      clearTimeout(t)
      s.off(event, h)
      resolve(p)
    }
    s.on(event, h)
  })
}
/** Belirli süre içinde koşula uyan olay GELMEMELİ */
function silence(s: Socket, event: string, pred: (p: any) => boolean = () => true, ms = 800) {
  return new Promise<void>((resolve, reject) => {
    const h = (p: unknown) => {
      if (pred(p)) {
        s.off(event, h)
        reject(new Error(`beklenmeyen olay: ${event}`))
      }
    }
    s.on(event, h)
    setTimeout(() => {
      s.off(event, h)
      resolve()
    }, ms)
  })
}
const send = (c: Citizen, key: string, body: string, clientId = cid()) => c.client.post(`/chat/${key}/messages`, { body, clientId }, tok(c))

async function found(c: Citizen) {
  const res = await c.client.post('/dynasties', { name: `Soy ${randomUUID().replace(/[^a-f]/g, '').slice(0, 8)}`, emblem: 2 }, tok(c))
  if (res.status !== 201) throw new Error(`kurma başarısız: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body.dynasty.id as string
}
async function join(head: Citizen, dynastyId: string, c: Citizen) {
  const inv = await head.client.post(`/dynasties/${dynastyId}/invites`, { username: c.profile.username, role: 'MEMBER' }, tok(head))
  const acc = await c.client.post(`/dynasties/invites/${inv.body.id}/accept`, {}, tok(c))
  if (acc.status !== 201) throw new Error(`kabul başarısız: ${acc.status} ${JSON.stringify(acc.body)}`)
}

describe('bağlantı', () => {
  it('token yoksa, geçersizse ya da vatandaşlık yoksa bağlantı reddedilir', async () => {
    expect(await rejected(undefined)).toBe('UNAUTHORIZED')
    expect(await rejected('bozuk.token.degeri')).toBe('UNAUTHORIZED')
    const u = await registerUser(app)
    expect(await rejected(u.tokens.accessToken)).toBe('NO_PROFILE')
    const c = await registerCitizen(app)
    expect(await rejected(tok(c))).toBe('CONNECTED')
  })

  it('çevrimiçi durumu: bağlanınca online olayı ve profil, son bağlantı kopunca offline', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const sb = await connect(b)
    const gotOnline = waitFor(sb, 'player:online', (p) => p.playerId === a.profile.id)
    const sa1 = await connect(a)
    const sa2 = await connect(a)
    const on = await gotOnline
    expect(on.online).toBeGreaterThanOrEqual(2)
    expect((await b.client.get(`/players/${a.profile.id}`, tok(b))).body.online).toBe(true)
    // İki sekmeden biri kapanınca hâlâ çevrimiçi
    const noOffline = silence(sb, 'player:offline', (p) => p.playerId === a.profile.id, 600)
    sa1.disconnect()
    await noOffline
    const gotOffline = waitFor(sb, 'player:offline', (p) => p.playerId === a.profile.id)
    sa2.disconnect()
    await gotOffline
    expect((await b.client.get(`/players/${a.profile.id}`, tok(b))).body.online).toBe(false)
  })

  it('kopmuş (süresi dolmuş) bağlantı süpürücüyle çevrimdışı olur', async () => {
    const a = await registerCitizen(app)
    const presence = app.get(PresenceService)
    const redis = app.get(RedisService)
    await redis.zadd(`presence:sockets:${a.profile.id}`, Date.now() - 1000, 'olu-soket')
    await redis.zadd('presence:players', Date.now() - 1000, a.profile.id)
    expect((await presence.isOnline([a.profile.id])).size).toBe(0)
    await presence.sweep()
    expect(await redis.zscore('presence:players', a.profile.id)).toBeNull()
  })

  it('çıkış yapılınca açık soket "session:revoked" alır ve kesilir', async () => {
    const a = await registerCitizen(app)
    const s = await connect(a)
    const revoked = waitFor(s, 'session:revoked')
    const closed = new Promise<string>((r) => s.once('disconnect', (reason) => r(reason)))
    expect((await a.client.post('/auth/logout', {}, tok(a))).status).toBeLessThan(300)
    await revoked
    expect(await closed).toBe('io server disconnect')
  })
})

describe('sohbet', () => {
  it('özel mesaj: iki tarafa canlı ulaşır, anahtar karşı tarafa göredir; aynı clientId tek kayıt; okunmamış sayacı', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const [sa, sb] = await Promise.all([connect(a), connect(b)])
    const toB = waitFor(sb, 'chat:new_message', (p) => p.message.body === 'Selam')
    const toA = waitFor(sa, 'chat:new_message', (p) => p.message.body === 'Selam')
    const clientId = cid()
    const r1 = await send(a, `dm:${b.profile.id}`, 'Selam', clientId)
    expect(r1.status).toBe(201)
    expect(r1.body.channel).toBe(`dm:${b.profile.id}`)
    const mb = (await toB).message
    expect(mb.channel).toBe(`dm:${a.profile.id}`)
    expect(mb.mine).toBe(false)
    expect((await toA).message.mine).toBe(true)
    // Tekrar gönderim (ağ hatası sonrası): aynı mesaj döner
    const r2 = await send(a, `dm:${b.profile.id}`, 'Selam', clientId)
    expect(r2.body.id).toBe(r1.body.id)
    expect(await prisma.chatMessage.count({ where: { senderId: a.profile.id } })).toBe(1)

    const ch = (await b.client.get('/chat/channels', tok(b))).body.find((c: any) => c.key === `dm:${a.profile.id}`)
    expect(ch.unread).toBe(1)
    expect(ch.peer.online).toBe(true)
    const rd = await b.client.post(`/chat/dm:${a.profile.id}/read`, { lastId: r1.body.id }, tok(b))
    expect(rd.body.unread).toBe(0)
    const hist = await b.client.get(`/chat/dm:${a.profile.id}/messages`, tok(b))
    expect(hist.body.messages.map((m: any) => m.body)).toEqual(['Selam'])
    // Üçüncü kişi bu diziyi göremez (kendi anahtarıyla farklı bir dizi açılır)
    const c = await registerCitizen(app)
    expect((await c.client.get(`/chat/dm:${a.profile.id}/messages`, tok(c))).body.messages).toEqual([])
    expect((await send(a, `dm:${a.profile.id}`, 'ben')).body.error.code).toBe('SELF_MESSAGE')
  })

  it('genel sohbet herkese ulaşır; engelleme: özel mesaj yasak, engellenenin genel mesajları geçmişte gizli', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const sb = await connect(b)
    const got = waitFor(sb, 'chat:new_message', (p) => p.message.channel === 'global' && p.message.sender.id === a.profile.id)
    expect((await send(a, 'global', 'Herkese merhaba')).status).toBe(201)
    await got
    const bl = await b.client.post('/chat/blocks', { username: a.profile.username }, tok(b))
    expect(bl.status).toBe(201)
    expect(bl.body[0].player.id).toBe(a.profile.id)
    expect((await send(a, `dm:${b.profile.id}`, 'Neden?')).status).toBe(403)
    expect((await send(b, `dm:${a.profile.id}`, 'Yazma')).status).toBe(403)
    const hist = (await b.client.get('/chat/global/messages?limit=100', tok(b))).body
    expect(hist.blocked).toContain(a.profile.id)
    expect(hist.messages.some((m: any) => m.sender.id === a.profile.id)).toBe(false)
    expect((await b.client.del(`/chat/blocks/${a.profile.id}`, tok(b))).body).toEqual([])
    expect((await send(a, `dm:${b.profile.id}`, 'Barıştık')).status).toBe(201)
    expect((await b.client.post('/chat/blocks', { username: b.profile.username }, tok(b))).body.error.code).toBe('SELF_BLOCK')
  })

  it('hanedan sohbeti yalnızca üyelere; ayrılan üye artık mesaj almaz', async () => {
    const head = await registerCitizen(app)
    const m = await registerCitizen(app)
    const out = await registerCitizen(app)
    const dynastyId = await found(head)
    const key = `dynasty:${dynastyId}`
    const sm = await connect(m)
    const joined = waitFor(sm, 'dynasty:member_joined', (p) => p.dynastyId === dynastyId && p.player.id === m.profile.id)
    await join(head, dynastyId, m)
    await joined
    expect((await out.client.get(`/chat/${key}/messages`, tok(out))).status).toBe(404)
    expect((await send(out, key, 'sızma')).status).toBe(404)
    const so = await connect(out)
    const got = waitFor(sm, 'chat:new_message', (p) => p.message.channel === key && p.message.body === 'Toplantı')
    const leak = silence(so, 'chat:new_message', (p) => p.message.channel === key)
    expect((await send(head, key, 'Toplantı')).status).toBe(201)
    await Promise.all([got, leak])
    expect((await m.client.get('/chat/channels', tok(m))).body.some((c: any) => c.key === key)).toBe(true)

    const left = waitFor(sm, 'dynasty:member_left', (p) => p.player.id === m.profile.id)
    expect((await m.client.post(`/dynasties/${dynastyId}/leave`, {}, tok(m))).status).toBeLessThan(300)
    await left
    const after = silence(sm, 'chat:new_message', (p) => p.message.channel === key)
    await send(head, key, 'Gizli plan')
    await after
    expect((await m.client.get(`/chat/${key}/messages`, tok(m))).status).toBe(404)
  })

  it(`hız sınırı: ${CHAT_RATE_MAX} mesajdan sonra 429`, async () => {
    const a = await registerCitizen(app)
    for (let i = 0; i < CHAT_RATE_MAX; i++) expect((await send(a, 'global', `m${i}`)).status).toBe(201)
    const r = await send(a, 'global', 'fazla')
    expect(r.status).toBe(429)
    expect(r.body.error.code).toBe('RATE_LIMITED')
    expect((await send(a, 'global', '   ')).status).toBe(400)
  })

  it(`şikâyet: kendi mesajı ve tekrar şikâyet reddedilir; ${CHAT_REPORT_HIDE_THRESHOLD} şikâyette gizlenir; kendi mesajını silme`, async () => {
    const a = await registerCitizen(app)
    const rs = await Promise.all(Array.from({ length: CHAT_REPORT_HIDE_THRESHOLD }, () => registerCitizen(app)))
    const s0 = await connect(rs[0]!)
    const msg = (await send(a, 'global', 'Kötü söz')).body
    expect((await a.client.post(`/chat/messages/${msg.id}/report`, { reason: 'ABUSE' }, tok(a))).body.error.code).toBe('OWN_MESSAGE')
    const hiddenEv = waitFor(s0, 'chat:message_hidden', (p) => p.id === msg.id)
    for (const [i, r] of rs.entries()) {
      const res = await r.client.post(`/chat/messages/${msg.id}/report`, { reason: 'ABUSE', note: 'hakaret' }, tok(r))
      expect(res.status).toBe(201)
      expect(res.body.hidden).toBe(i === rs.length - 1)
    }
    expect((await rs[0]!.client.post(`/chat/messages/${msg.id}/report`, { reason: 'SPAM' }, tok(rs[0]!))).body.error.code).toBe('ALREADY_REPORTED')
    expect((await hiddenEv).reason).toBe('REPORTED')
    const hist = (await a.client.get('/chat/global/messages?limit=100', tok(a))).body.messages
    const h = hist.find((m: any) => m.id === msg.id)
    expect(h.hidden).toBe('REPORTED')
    expect(h.body).toBe('')
    expect(await prisma.contentReport.count({ where: { messageId: BigInt(msg.id), status: 'OPEN' } })).toBe(CHAT_REPORT_HIDE_THRESHOLD)

    const mine = (await send(rs[1]!, 'global', 'Yanlış yazdım')).body
    expect((await a.client.del(`/chat/messages/${mine.id}`, tok(a))).status).toBe(403)
    const del = waitFor(s0, 'chat:message_hidden', (p) => p.id === mine.id && p.reason === 'DELETED')
    expect((await rs[1]!.client.del(`/chat/messages/${mine.id}`, tok(rs[1]!))).status).toBe(200)
    await del
  })
})

describe('canlı bildirim ve olaylar', () => {
  it('transfer: alıcıya economy:transaction ve notification:new; yalnızca COMMIT sonrası yayın', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const sb = await connect(b)
    // Geri alınan işlemdeki bildirim hiçbir zaman yayınlanmaz
    const ghost = silence(sb, 'notification:new', (p) => p.notification.title === 'Hayalet')
    await prisma
      .$transaction(async (tx) => {
        await tx.notification.create({ data: { userId: b.user.id, kind: 'test', title: 'Hayalet', body: 'geri alınacak' } })
        throw new Error('geri al')
      })
      .catch(() => {})
    await ghost

    const tx = waitFor(sb, 'economy:transaction', (p) => p.amount === '250')
    const nt = waitFor(sb, 'notification:new')
    const r = await a.client.post('/bank/transfers', { to: b.profile.username, amount: 250, description: 'Borç', idempotencyKey: `rt-${cid()}` }, tok(a))
    expect(r.status).toBe(201)
    const e = await tx
    expect(e.type).toBe('TRANSFER')
    expect(e.accountKind).toBe('MAIN')
    const n = await nt
    expect(n.unread).toBeGreaterThanOrEqual(1)
  })

  it('yeniden bağlanınca "sync" kaçırılan bildirimleri getirir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    let sb = await connect(b)
    const first: any = await sb.emitWithAck('sync', {})
    const lastId = first.notifications.at(-1)?.id ?? null
    sb.disconnect()
    await a.client.post('/bank/transfers', { to: b.profile.username, amount: 75, description: 'Kaçırılan', idempotencyKey: `rt-${cid()}` }, tok(a))
    sb = await connect(b)
    const res: any = await sb.emitWithAck('sync', { notificationsAfter: lastId })
    expect(res.notifications.length).toBeGreaterThanOrEqual(1)
    expect(res.notifications.some((n: any) => n.title.includes('75') && n.body.includes('Kaçırılan'))).toBe(true)
    expect(res.unread).toBeGreaterThanOrEqual(1)
    expect(typeof res.online).toBe('number')
  })

  it('dünya gündemi: yeni hanedan kurulunca world:event yayınlanır', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const sb = await connect(b)
    const ev = waitFor(sb, 'world:event', (p) => p.event.actor?.id === a.profile.id)
    await found(a)
    expect((await ev).event.title.length).toBeGreaterThan(0)
  })
})
