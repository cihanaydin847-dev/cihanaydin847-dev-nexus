// Hanedan sistemi: kurma, üyelik, davet/transfer, hiyerarşi ve yetkiler, kasa.
// Her test gerçek API + PostgreSQL + Redis üzerinde çalışır.
import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import {
  DYNASTY_FOUNDING_FEE,
  DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT,
  LOYALTY_PENALTY_LEAVE,
  LOYALTY_PENALTY_TRANSFER,
  STARTING_GRANT,
} from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const key = () => randomUUID()
let seq = 0
const dynName = (p = 'Hanedan') => `${p} ${'abcdefghijklmnopqrstuvwxyz'[seq++ % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(Date.now() / 1000) % 26]}${'abcdefghijklmnopqrstuvwxyz'[Math.floor(Math.random() * 26)]}${randomUUID().replace(/[^a-f]/g, '').slice(0, 6)}`

async function balance(c: Citizen) {
  return (await prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })).balance
}

async function found(c: Citizen, extra: Record<string, unknown> = {}) {
  const res = await c.client.post('/dynasties', { name: dynName(), emblem: 3, motto: 'Birlik ve kudret', ...extra }, tok(c))
  if (res.status !== 201) throw new Error(`kurma başarısız: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body.dynasty.id as string
}

async function join(head: Citizen, dynastyId: string, c: Citizen, role = 'MEMBER') {
  const inv = await head.client.post(`/dynasties/${dynastyId}/invites`, { username: c.profile.username, role }, tok(head))
  if (inv.status !== 201) throw new Error(`davet başarısız: ${inv.status} ${JSON.stringify(inv.body)}`)
  const acc = await c.client.post(`/dynasties/invites/${inv.body.id}/accept`, {}, tok(c))
  if (acc.status !== 201) throw new Error(`kabul başarısız: ${acc.status} ${JSON.stringify(acc.body)}`)
}

describe('Hanedan kurma', () => {
  it('kuruluş harcı defterden düşer, kurucu reis olur, kasa 0 ile açılır, dünya gündemine yazılır', async () => {
    const a = await registerCitizen(app)
    const res = await a.client.post('/dynasties', { name: '  Kara   Şahinler ', emblem: 4, motto: 'Gökte ve yerde', joinPolicy: 'OPEN' }, tok(a))
    expect(res.status).toBe(201)
    expect(res.body.dynasty.name).toBe('Kara Şahinler')
    expect(res.body.membership.role).toBe('HEAD')
    expect(res.body.membership.treasury.balance).toBe('0')
    expect(res.body.membership.permissions).toContain('TREASURY_PAYOUT')
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - DYNASTY_FOUNDING_FEE))

    const tx = await a.client.get('/economy/transactions', tok(a))
    expect(tx.body[0]).toMatchObject({ type: 'DYNASTY_FOUNDING_FEE', amount: String(-DYNASTY_FOUNDING_FEE), counterparty: 'Hazine' })
    const agenda = await a.client.get('/world/agenda', tok(a))
    expect(agenda.body.some((e: { kind: string; title: string }) => e.kind === 'dynasty.founded' && e.title.includes('Kara Şahinler'))).toBe(true)
    const me = await a.client.get('/players/me', tok(a))
    expect(me.body.profile.dynasty).toMatchObject({ name: 'Kara Şahinler', role: 'HEAD', roleName: 'Hanedan Reisi' })
    const home = await a.client.get('/home', tok(a))
    expect(home.body.tasks.find((t: { id: string }) => t.id === 'dynasty')).toMatchObject({ done: true, lockedUntilPhase: null })
    expect((await ledger.health()).ok).toBe(true)
  })

  it('ad benzersizdir (Türkçe büyük/küçük harf duyarsız); ayrılmış ad ve geçersiz karakter reddedilir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const name = dynName('Işıklar')
    expect((await a.client.post('/dynasties', { name, emblem: 1 }, tok(a))).status).toBe(201)
    const dup = await b.client.post('/dynasties', { name: name.toLocaleUpperCase('tr-TR').replace('I', 'ı'), emblem: 1 }, tok(b))
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('NAME_TAKEN')
    expect((await b.client.get(`/dynasties/name-available?name=${encodeURIComponent(name)}`, tok(b))).body.available).toBe(false)
    expect((await b.client.post('/dynasties', { name: 'Hazine', emblem: 1 }, tok(b))).body.error.code).toBe('NAME_RESERVED')
    expect((await b.client.post('/dynasties', { name: 'Hanedan<b>', emblem: 1 }, tok(b))).status).toBe(400)
    expect(await balance(b)).toBe(BigInt(STARTING_GRANT))
  })

  it('aynı anda iki hanedan kurulamaz; yarışan 4 istekten yalnızca biri başarılı olur ve harç bir kez düşer', async () => {
    const a = await registerCitizen(app)
    const results = await Promise.all([0, 1, 2, 3].map(() => a.client.post('/dynasties', { name: dynName(), emblem: 2 }, tok(a))))
    expect(results.filter((r) => r.status === 201)).toHaveLength(1)
    expect(results.filter((r) => r.status === 409).every((r) => r.body.error.code === 'ALREADY_IN_DYNASTY')).toBe(true)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - DYNASTY_FOUNDING_FEE))
  })

  it('bakiyesi harcı karşılamayan kuramaz; hiçbir kayıt yazılmaz', async () => {
    const a = await registerCitizen(app)
    // Test ortamında oyuncunun bakiyesini harcın altına indir (defter kaydıyla, dengeli)
    const main = await prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: a.profile.id, kind: 'MAIN' } } })
    const mint = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
    const take = BigInt(STARTING_GRANT - DYNASTY_FOUNDING_FEE + 1)
    await prisma.$transaction((tx) =>
      ledger.post(tx, { type: 'ADMIN_ADJUSTMENT', idempotencyKey: `test-drain:${a.profile.id}`, description: 'Test', lines: [{ accountId: main.id, amount: -take }, { accountId: mint.id, amount: take }] }),
    )
    const name = dynName()
    const res = await a.client.post('/dynasties', { name, emblem: 0 }, tok(a))
    expect(res.status).toBe(422)
    expect(res.body.error.code).toBe('INSUFFICIENT_FUNDS')
    expect(res.body.error.message).toMatch(/kuruluş harcı/)
    expect(await prisma.dynasty.count({ where: { founderProfileId: a.profile.id } })).toBe(0)
    expect(await prisma.dynastyMember.count({ where: { playerId: a.profile.id } })).toBe(0)
    expect(await balance(a)).toBe(BigInt(DYNASTY_FOUNDING_FEE - 1))
  })

  it('istemciden gönderilen prestij/kasa/durum alanları yok sayılır', async () => {
    const a = await registerCitizen(app)
    const res = await a.client.post('/dynasties', { name: dynName(), emblem: 1, prestige: 99999, balance: 1e9, status: 'DISSOLVED', founderProfileId: randomUUID() }, tok(a))
    expect(res.status).toBe(201)
    expect(res.body.dynasty).toMatchObject({ prestige: 0, status: 'ACTIVE' })
    expect(res.body.dynasty.founder.id).toBe(a.profile.id)
    expect(res.body.membership.treasury.balance).toBe('0')
  })
})

describe('Üyelik: başvuru, açık katılım, davet', () => {
  it('başvuru → yetkili onayı → üyelik; reddedilen başvuru bildirimi gider', async () => {
    const head = await registerCitizen(app)
    const did = await found(head, { joinPolicy: 'APPLICATION' })
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const ra = await a.client.post(`/dynasties/${did}/apply`, { message: 'Sadakatle hizmet ederim.' }, tok(a))
    expect(ra.status).toBe(201)
    expect(ra.body.joined).toBe(false)
    expect((await a.client.post(`/dynasties/${did}/apply`, {}, tok(a))).body.error.code).toBe('ALREADY_APPLIED')
    const rb = await b.client.post(`/dynasties/${did}/apply`, {}, tok(b))

    // Üye olmayan / yetkisiz kişi başvuruları göremez ve onaylayamaz
    expect((await a.client.get(`/dynasties/${did}/applications`, tok(a))).status).toBe(403)
    expect((await b.client.post(`/dynasties/applications/${ra.body.applicationId}/approve`, {}, tok(b))).status).toBe(403)

    const list = await head.client.get(`/dynasties/${did}/applications`, tok(head))
    expect(list.body.map((x: { applicant: { id: string } }) => x.applicant.id).sort()).toEqual([a.profile.id, b.profile.id].sort())
    expect((await head.client.post(`/dynasties/applications/${ra.body.applicationId}/approve`, {}, tok(head))).status).toBe(204)
    expect((await head.client.post(`/dynasties/applications/${rb.body.applicationId}/reject`, {}, tok(head))).status).toBe(204)
    expect((await head.client.post(`/dynasties/applications/${ra.body.applicationId}/approve`, {}, tok(head))).body.error.code).toBe('APPLICATION_CLOSED')

    const mineA = await a.client.get('/dynasties/mine', tok(a))
    expect(mineA.body.membership.role).toBe('MEMBER')
    expect(mineA.body.membership.permissions).toEqual([])
    expect((await b.client.get('/dynasties/mine', tok(b))).body.dynasty).toBeNull()
    const nb = await b.client.get('/notifications', tok(b))
    expect(nb.body.items.some((n: { kind: string }) => n.kind === 'dynasty.application_declined')).toBe(true)
    const nh = await head.client.get('/notifications', tok(head))
    expect(nh.body.items.filter((n: { kind: string }) => n.kind === 'dynasty.application').length).toBe(2)
  })

  it('açık hanedana doğrudan katılım; yalnızca davetli hanedana başvuru reddedilir', async () => {
    const h1 = await registerCitizen(app)
    const open = await found(h1, { joinPolicy: 'OPEN' })
    const h2 = await registerCitizen(app)
    const closed = await found(h2, { joinPolicy: 'INVITE_ONLY' })
    const a = await registerCitizen(app)
    expect((await a.client.post(`/dynasties/${closed}/apply`, {}, tok(a))).body.error.code).toBe('INVITE_ONLY')
    const r = await a.client.post(`/dynasties/${open}/apply`, {}, tok(a))
    expect(r.body.joined).toBe(true)
    expect((await a.client.get(`/dynasties/${open}`, tok(a))).body.memberCount).toBe(2)
    // Üyeyken başka hanedana başvuramaz (geçiş yalnızca transfer teklifiyle)
    expect((await a.client.post(`/dynasties/${closed}/apply`, {}, tok(a))).body.error.code).toBe('ALREADY_IN_DYNASTY')
  })

  it('aynı oyuncu iki açık hanedana aynı anda katılamaz (yarış koşulu)', async () => {
    const hs = await Promise.all([registerCitizen(app), registerCitizen(app), registerCitizen(app)])
    const ids = await Promise.all(hs.map((h) => found(h, { joinPolicy: 'OPEN' })))
    const a = await registerCitizen(app)
    const rs = await Promise.all(ids.map((id) => a.client.post(`/dynasties/${id}/apply`, {}, tok(a))))
    expect(rs.filter((r) => r.status === 201 && r.body.joined)).toHaveLength(1)
    expect(await prisma.dynastyMember.count({ where: { playerId: a.profile.id, leftAt: null } })).toBe(1)
  })

  it('davet: kabul, reddetme, geri çekme, süresi dolan davet; davet edilemeyecek durumlar', async () => {
    const head = await registerCitizen(app)
    const did = await found(head, { joinPolicy: 'INVITE_ONLY' })
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const c = await registerCitizen(app)
    expect((await head.client.post(`/dynasties/${did}/invites`, { username: 'yok_boyle_biri' }, tok(head))).status).toBe(404)
    expect((await head.client.post(`/dynasties/${did}/invites`, { username: head.profile.username }, tok(head))).body.error.code).toBe('SELF_INVITE')
    // Yetkisiz üye davet gönderemez
    const ia = await head.client.post(`/dynasties/${did}/invites`, { username: a.profile.username, message: 'Bize katıl' }, tok(head))
    expect(ia.status).toBe(201)
    expect(ia.body.isTransfer).toBe(false)
    expect((await head.client.post(`/dynasties/${did}/invites`, { username: a.profile.username }, tok(head))).body.error.code).toBe('ALREADY_INVITED')
    const mineA = await a.client.get('/dynasties/mine', tok(a))
    expect(mineA.body.invites[0]).toMatchObject({ id: ia.body.id, message: 'Bize katıl' })
    // Başkasının davetini kabul edemez
    expect((await b.client.post(`/dynasties/invites/${ia.body.id}/accept`, {}, tok(b))).status).toBe(404)
    expect((await a.client.post(`/dynasties/invites/${ia.body.id}/accept`, {}, tok(a))).status).toBe(201)
    expect((await a.client.post(`/dynasties/${did}/invites`, { username: b.profile.username }, tok(a))).status).toBe(403)
    expect((await head.client.post(`/dynasties/${did}/invites`, { username: a.profile.username }, tok(head))).body.error.code).toBe('ALREADY_MEMBER')

    const ib = await head.client.post(`/dynasties/${did}/invites`, { username: b.profile.username }, tok(head))
    expect((await b.client.post(`/dynasties/invites/${ib.body.id}/decline`, {}, tok(b))).status).toBe(204)
    expect((await b.client.post(`/dynasties/invites/${ib.body.id}/accept`, {}, tok(b))).body.error.code).toBe('INVITE_CLOSED')

    const ic = await head.client.post(`/dynasties/${did}/invites`, { username: c.profile.username }, tok(head))
    expect((await head.client.del(`/dynasties/invites/${ic.body.id}`, tok(head))).status).toBe(204)
    expect((await c.client.post(`/dynasties/invites/${ic.body.id}/accept`, {}, tok(c))).body.error.code).toBe('INVITE_CLOSED')

    const ic2 = await head.client.post(`/dynasties/${did}/invites`, { username: c.profile.username }, tok(head))
    await prisma.dynastyInvite.update({ where: { id: ic2.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect((await c.client.post(`/dynasties/invites/${ic2.body.id}/accept`, {}, tok(c))).body.error.code).toBe('INVITE_EXPIRED')
    expect((await c.client.get('/dynasties/mine', tok(c))).body.dynasty).toBeNull()
  })

  it('kendi isteğiyle ayrılan üye sadakat kaybeder ve 24 saat başvuru yapamaz; çıkarılan üye cezalandırılmaz', async () => {
    const head = await registerCitizen(app)
    const did = await found(head, { joinPolicy: 'OPEN' })
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    await a.client.post(`/dynasties/${did}/apply`, {}, tok(a))
    await b.client.post(`/dynasties/${did}/apply`, {}, tok(b))
    expect((await a.client.post(`/dynasties/${did}/leave`, {}, tok(a))).body.dissolved).toBe(false)
    const meA = await a.client.get('/players/me', tok(a))
    expect(meA.body.profile.loyalty).toBe(50 - LOYALTY_PENALTY_LEAVE)
    expect(meA.body.profile.dynasty).toBeNull()
    const again = await a.client.post(`/dynasties/${did}/apply`, {}, tok(a))
    expect(again.body.error.code).toBe('REJOIN_COOLDOWN')
    expect((await a.client.get('/dynasties/mine', tok(a))).body.cooldownUntil).not.toBeNull()

    expect((await head.client.post(`/dynasties/${did}/members/${b.profile.id}/kick`, {}, tok(head))).status).toBe(201)
    expect((await b.client.get('/players/me', tok(b))).body.profile.loyalty).toBe(50)
    expect((await b.client.post(`/dynasties/${did}/apply`, {}, tok(b))).body.joined).toBe(true)
    // Üyelik geçmişi korunur
    const hist = await b.client.get(`/dynasties/memberships/${b.profile.id}`, tok(b))
    expect(hist.body.map((h: { leaveReason: string | null }) => h.leaveReason)).toEqual([null, 'KICKED'])
  })
})

describe('Hiyerarşi ve yetkiler', () => {
  it('görev atama: kontenjan, rütbe sınırı; konsül kendi rütbesini veremez, üst rütbeyi çıkaramaz', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const [consul, eco, m1, m2] = await Promise.all([registerCitizen(app), registerCitizen(app), registerCitizen(app), registerCitizen(app)])
    for (const c of [consul, eco, m1, m2]) await join(head, did, c)

    const set = (by: Citizen, who: Citizen, role: string) => by.client.post(`/dynasties/${did}/members/${who.profile.id}/role`, { role }, tok(by))
    expect((await set(head, consul, 'CONSUL')).status).toBe(201)
    expect((await set(head, m1, 'CONSUL')).body.error.code).toBe('ROLE_TAKEN')
    expect((await set(head, m1, 'HEAD')).status).toBe(400)
    expect((await set(consul, eco, 'ECONOMY_MINISTER')).status).toBe(201)
    expect((await set(consul, m1, 'CONSUL')).status).toBe(403) // kendi rütbesini veremez
    expect((await set(consul, head, 'MEMBER')).status).toBe(403) // üst rütbeye dokunamaz
    expect((await set(eco, m1, 'BANNER_LORD')).status).toBe(403) // ekonomi bakanının atama yetkisi yok
    expect((await set(m1, m2, 'BANNER_LORD')).status).toBe(403)
    expect((await set(consul, consul, 'MEMBER')).body.error.code).toBe('SELF_ROLE')

    expect((await consul.client.post(`/dynasties/${did}/members/${head.profile.id}/kick`, {}, tok(consul))).status).toBe(403)
    expect((await eco.client.post(`/dynasties/${did}/members/${m1.profile.id}/kick`, {}, tok(eco))).status).toBe(403)
    expect((await consul.client.post(`/dynasties/${did}/members/${m2.profile.id}/kick`, {}, tok(consul))).status).toBe(201)

    const d = (await head.client.get(`/dynasties/${did}`, tok(head))).body
    expect(d.members.map((m: { role: string }) => m.role)).toEqual(['HEAD', 'CONSUL', 'ECONOMY_MINISTER', 'MEMBER'])
    const nEco = await eco.client.get('/notifications', tok(eco))
    expect(nEco.body.items.some((n: { kind: string }) => n.kind === 'dynasty.role_changed')).toBe(true)
  })

  it('aynı anda iki kişiye konsüllük verilemez (yarış koşulu)', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const ms = await Promise.all([registerCitizen(app), registerCitizen(app), registerCitizen(app)])
    for (const m of ms) await join(head, did, m)
    const rs = await Promise.all(ms.map((m) => head.client.post(`/dynasties/${did}/members/${m.profile.id}/role`, { role: 'CONSUL' }, tok(head))))
    expect(rs.filter((r) => r.status === 201)).toHaveLength(1)
    expect(await prisma.dynastyMember.count({ where: { dynastyId: did, role: 'CONSUL', leftAt: null } })).toBe(1)
  })

  it('reislik devri; reis üyeler varken ayrılamaz; tek üye reis ayrılınca hanedan dağılır ve kasa reise döner', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const a = await registerCitizen(app)
    await join(head, did, a)
    expect((await head.client.post(`/dynasties/${did}/leave`, {}, tok(head))).body.error.code).toBe('HEAD_MUST_TRANSFER')
    expect((await a.client.post(`/dynasties/${did}/transfer-head`, { profileId: a.profile.id }, tok(a))).status).toBe(403)
    expect((await head.client.post(`/dynasties/${did}/transfer-head`, { profileId: a.profile.id }, tok(head))).status).toBe(201)
    let d = (await a.client.get(`/dynasties/${did}`, tok(a))).body
    expect(d.head.id).toBe(a.profile.id)
    expect(d.members.find((m: { profileId: string }) => m.profileId === head.profile.id).role).toBe('CONSUL')

    // Eski reis (artık konsül) ayrılır; yeni reis kasaya bağış yapar ve tek başına kalınca ayrılır
    await head.client.post(`/dynasties/${did}/leave`, {}, tok(head))
    await a.client.post(`/dynasties/${did}/treasury/deposit`, { amount: 3000, idempotencyKey: key() }, tok(a))
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - 3000))
    expect((await a.client.post(`/dynasties/${did}/leave`, {}, tok(a))).body.dissolved).toBe(true)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT))
    d = (await a.client.get(`/dynasties/${did}`, tok(a))).body
    expect(d.status).toBe('DISSOLVED')
    expect(d.memberCount).toBe(0)
    expect((await a.client.get('/dynasties', tok(a))).body.some((x: { id: string }) => x.id === did)).toBe(false)
    expect((await a.client.post(`/dynasties/${did}/apply`, {}, tok(a))).body.error.code).toBe('DYNASTY_DISSOLVED')
    expect((await ledger.health()).ok).toBe(true)
  })

  it('ayarlar: medya bakanı tanıtımı düzenler ama yönetmeliği düzenleyemez; üye hiçbirini düzenleyemez', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const media = await registerCitizen(app)
    const m = await registerCitizen(app)
    await join(head, did, media, 'MEDIA_MINISTER')
    await join(head, did, m)
    expect((await media.client.patch(`/dynasties/${did}`, { motto: 'Yeni slogan', description: 'Tanıtım' }, tok(media))).status).toBe(200)
    expect((await media.client.patch(`/dynasties/${did}`, { charter: 'Kural 1' }, tok(media))).status).toBe(403)
    expect((await m.client.patch(`/dynasties/${did}`, { motto: 'x' }, tok(m))).status).toBe(403)
    const r = await head.client.patch(`/dynasties/${did}`, { charter: 'Madde 1: Kasaya her hafta bağış yapılır.', joinPolicy: 'OPEN' }, tok(head))
    expect(r.body).toMatchObject({ motto: 'Yeni slogan', charter: 'Madde 1: Kasaya her hafta bağış yapılır.', joinPolicy: 'OPEN' })
    // Tarih: üyeler tüm olayları, dışarıdakiler yalnızca kamuya açık olanları görür
    const outsider = await registerCitizen(app)
    const inner = (await m.client.get(`/dynasties/${did}/history`, tok(m))).body
    const outer = (await outsider.client.get(`/dynasties/${did}/history`, tok(outsider))).body
    expect(inner.some((e: { kind: string }) => e.kind === 'dynasty.updated')).toBe(true)
    expect(outer.every((e: { kind: string }) => ['dynasty.founded', 'dynasty.head_changed', 'dynasty.transfer_in', 'dynasty.dissolved'].includes(e.kind))).toBe(true)
  })
})

describe('Hanedan kasası', () => {
  it('bağış ve ödeme çift taraflı defterden geçer; çift tıklama aynı ödemeyi iki kez yapmaz', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const a = await registerCitizen(app)
    await join(head, did, a)
    const k = key()
    const [d1, d2] = await Promise.all([
      a.client.post(`/dynasties/${did}/treasury/deposit`, { amount: 2000, idempotencyKey: k }, tok(a)),
      a.client.post(`/dynasties/${did}/treasury/deposit`, { amount: 2000, idempotencyKey: k }, tok(a)),
    ])
    expect([d1.status, d2.status].filter((s) => s === 201).length).toBeGreaterThanOrEqual(1)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - 2000))
    const t = await head.client.get(`/dynasties/${did}/treasury`, tok(head))
    expect(t.body.balance).toBe('2000')
    expect(t.body.lines[0]).toMatchObject({ type: 'DYNASTY_DEPOSIT', amount: '2000', counterparty: a.profile.username })

    const pk = key()
    const pay = await head.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 500, reason: 'Haftalık maaş', idempotencyKey: pk }, tok(head))
    expect(pay.status).toBe(201)
    expect(pay.body.balance).toBe('1500')
    await head.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 500, reason: 'Haftalık maaş', idempotencyKey: pk }, tok(head))
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - 2000 + 500))
    expect((await a.client.get('/notifications', tok(a))).body.items.some((n: { kind: string }) => n.kind === 'dynasty.payout')).toBe(true)

    const over = await head.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 999999, reason: 'Fazla', idempotencyKey: key() }, tok(head))
    expect(over.status).toBe(422)
    expect(over.body.error.code).toBe('INSUFFICIENT_FUNDS')
    expect((await ledger.health()).ok).toBe(true)
  })

  it('yetkisiz üye ödeme yapamaz, kasayı göremez; dışarıdakine ödeme yapılamaz; bağış bakiyeyi aşamaz', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const a = await registerCitizen(app)
    const outsider = await registerCitizen(app)
    await join(head, did, a)
    await head.client.post(`/dynasties/${did}/treasury/deposit`, { amount: 1000, idempotencyKey: key() }, tok(head))
    expect((await a.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 10, reason: 'Kendime', idempotencyKey: key() }, tok(a))).status).toBe(403)
    expect((await outsider.client.get(`/dynasties/${did}/treasury`, tok(outsider))).status).toBe(403)
    expect((await outsider.client.post(`/dynasties/${did}/treasury/deposit`, { amount: 10, idempotencyKey: key() }, tok(outsider))).status).toBe(403)
    expect((await head.client.post(`/dynasties/${did}/treasury/payout`, { profileId: outsider.profile.id, amount: 10, reason: 'Dışarı', idempotencyKey: key() }, tok(head))).status).toBe(404)
    const tooMuch = await a.client.post(`/dynasties/${did}/treasury/deposit`, { amount: STARTING_GRANT + 1, idempotencyKey: key() }, tok(a))
    expect(tooMuch.body.error.code).toBe('INSUFFICIENT_FUNDS')
    expect((await a.client.post(`/dynasties/${did}/treasury/deposit`, { amount: -50, idempotencyKey: key() }, tok(a))).status).toBe(400)
  })

  it('reis dışındaki yetkili günlük ödeme sınırına tabidir ve kendine ödeme yapamaz', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const eco = await registerCitizen(app)
    const a = await registerCitizen(app)
    await join(head, did, eco, 'ECONOMY_MINISTER')
    await join(head, did, a)
    // Kasayı sınırın üstünde doldurmak için sistemden test parası (yalnızca test ortamında doğrudan defter kaydı)
    const t = await prisma.account.findUniqueOrThrow({ where: { dynastyId_kind: { dynastyId: did, kind: 'MAIN' } } })
    const mint = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
    await prisma.$transaction((tx) =>
      ledger.post(tx, { type: 'ADMIN_ADJUSTMENT', idempotencyKey: `test-fund:${did}`, description: 'Test fonu', lines: [{ accountId: mint.id, amount: -50_000n }, { accountId: t.id, amount: 50_000n }] }),
    )
    expect((await eco.client.post(`/dynasties/${did}/treasury/payout`, { profileId: eco.profile.id, amount: 10, reason: 'Kendime', idempotencyKey: key() }, tok(eco))).status).toBe(403)
    const ok = await eco.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: DYNASTY_OFFICER_DAILY_PAYOUT_LIMIT - 100, reason: 'Ödül', idempotencyKey: key() }, tok(eco))
    expect(ok.status).toBe(201)
    const mine = await eco.client.get('/dynasties/mine', tok(eco))
    expect(mine.body.membership.payoutAllowanceLeft).toBe('100')
    const over = await eco.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 101, reason: 'Fazla', idempotencyKey: key() }, tok(eco))
    expect(over.body.error.code).toBe('PAYOUT_LIMIT')
    // Reis sınırsız
    expect((await head.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 25_000, reason: 'Büyük ödül', idempotencyKey: key() }, tok(head))).status).toBe(201)
    expect((await head.client.get('/dynasties/mine', tok(head))).body.membership.payoutAllowanceLeft).toBeNull()
    expect((await ledger.health()).ok).toBe(true)
  })

  it('eşzamanlı ödemeler kasayı eksiye düşüremez', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const a = await registerCitizen(app)
    await join(head, did, a)
    await head.client.post(`/dynasties/${did}/treasury/deposit`, { amount: 1000, idempotencyKey: key() }, tok(head))
    const rs = await Promise.all(
      Array.from({ length: 6 }, () => head.client.post(`/dynasties/${did}/treasury/payout`, { profileId: a.profile.id, amount: 300, reason: 'Paylaşım', idempotencyKey: key() }, tok(head))),
    )
    expect(rs.filter((r) => r.status === 201)).toHaveLength(3)
    expect((await head.client.get(`/dynasties/${did}/treasury`, tok(head))).body.balance).toBe('100')
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT + 900))
  })
})

describe('Transfer teklifleri', () => {
  it('başka hanedanın üyesine görev ve primli teklif: kabulde üyelik taşınır, prim kasadan ödenir, sadakat düşer, gündeme yazılır', async () => {
    const h1 = await registerCitizen(app)
    const d1 = await found(h1)
    const h2 = await registerCitizen(app)
    const d2 = await found(h2)
    const star = await registerCitizen(app)
    await join(h1, d1, star)
    await h2.client.post(`/dynasties/${d2}/treasury/deposit`, { amount: 3000, idempotencyKey: key() }, tok(h2))

    const offer = await h2.client.post(`/dynasties/${d2}/invites`, { username: star.profile.username, role: 'CONSUL', bonus: 2500, message: 'Konsüllük ve prim' }, tok(h2))
    expect(offer.status).toBe(201)
    expect(offer.body.isTransfer).toBe(true)
    expect((await star.client.get('/notifications', tok(star))).body.items[0].kind).toBe('dynasty.transfer_offer')
    expect((await star.client.get('/dynasties/mine', tok(star))).body.invites[0]).toMatchObject({ isTransfer: true, bonus: '2500', role: 'CONSUL' })

    const acc = await star.client.post(`/dynasties/invites/${offer.body.id}/accept`, {}, tok(star))
    expect(acc.status).toBe(201)
    expect(acc.body.dynasty.id).toBe(d2)
    expect(acc.body.membership.role).toBe('CONSUL')
    expect(await balance(star)).toBe(BigInt(STARTING_GRANT + 2500))
    expect((await star.client.get('/players/me', tok(star))).body.profile.loyalty).toBe(50 - LOYALTY_PENALTY_TRANSFER)
    expect((await h1.client.get(`/dynasties/${d1}`, tok(h1))).body.memberCount).toBe(1)
    const hist = await star.client.get(`/dynasties/memberships/${star.profile.id}`, tok(star))
    expect(hist.body[1].leaveReason).toBe('TRANSFERRED')
    const agenda = (await star.client.get('/world/agenda', tok(star))).body
    expect(agenda.some((e: { kind: string; actor: { id: string } }) => e.kind === 'dynasty.transfer_in' && e.actor.id === star.profile.id)).toBe(true)
    expect((await h1.client.get('/notifications', tok(h1))).body.items.some((n: { kind: string }) => n.kind === 'dynasty.member_left')).toBe(true)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('kasa primi karşılamıyorsa teklif kabul edilemez ve oyuncu eski hanedanında kalır; reis transfer olamaz', async () => {
    const h1 = await registerCitizen(app)
    const d1 = await found(h1)
    const h2 = await registerCitizen(app)
    const d2 = await found(h2)
    const p = await registerCitizen(app)
    await join(h1, d1, p)
    await h2.client.post(`/dynasties/${d2}/treasury/deposit`, { amount: 1000, idempotencyKey: key() }, tok(h2))
    expect((await h2.client.post(`/dynasties/${d2}/invites`, { username: p.profile.username, bonus: 5000 }, tok(h2))).body.error.code).toBe('INSUFFICIENT_FUNDS')
    const offer = await h2.client.post(`/dynasties/${d2}/invites`, { username: p.profile.username, bonus: 800 }, tok(h2))
    // Kasa teklif sonrası boşaltılır
    await h2.client.post(`/dynasties/${d2}/treasury/payout`, { profileId: h2.profile.id, amount: 900, reason: 'Geri çekim', idempotencyKey: key() }, tok(h2))
    const acc = await p.client.post(`/dynasties/invites/${offer.body.id}/accept`, {}, tok(p))
    expect(acc.status).toBe(422)
    const mine = (await p.client.get('/dynasties/mine', tok(p))).body
    expect(mine.dynasty.id).toBe(d1)
    expect((await p.client.get('/players/me', tok(p))).body.profile.loyalty).toBe(50)

    const toHead = await h2.client.post(`/dynasties/${d2}/invites`, { username: h1.profile.username }, tok(h2))
    expect((await h1.client.post(`/dynasties/invites/${toHead.body.id}/accept`, {}, tok(h1))).body.error.code).toBe('HEAD_MUST_TRANSFER')
  })

  it('yetkili yalnızca kendi rütbesinin altındaki görevi teklif edebilir; primi yalnızca kasa yetkilisi ekleyebilir', async () => {
    const head = await registerCitizen(app)
    const did = await found(head)
    const ops = await registerCitizen(app)
    await join(head, did, ops, 'OPERATIONS_CHIEF')
    const x = await registerCitizen(app)
    expect((await ops.client.post(`/dynasties/${did}/invites`, { username: x.profile.username, role: 'BANNER_LORD' }, tok(ops))).status).toBe(403)
    expect((await ops.client.post(`/dynasties/${did}/invites`, { username: x.profile.username, bonus: 10 }, tok(ops))).status).toBe(403)
    expect((await ops.client.post(`/dynasties/${did}/invites`, { username: x.profile.username }, tok(ops))).status).toBe(201)
  })
})

describe('Liste ve kamuya açık bilgiler', () => {
  it('hanedan listesi, arama, detay; kasa bakiyesi dışarıya gösterilmez', async () => {
    const head = await registerCitizen(app)
    const name = dynName('Aramalık')
    const res = await head.client.post('/dynasties', { name, emblem: 5, joinPolicy: 'OPEN' }, tok(head))
    const did = res.body.dynasty.id
    const outsider = await registerCitizen(app)
    const list = await outsider.client.get(`/dynasties?q=${encodeURIComponent(name.slice(0, 12).toLocaleUpperCase('tr-TR'))}`, tok(outsider))
    expect(list.body.find((d: { id: string }) => d.id === did)).toMatchObject({ name, memberCount: 1, head: { id: head.profile.id } })
    const detail = await outsider.client.get(`/dynasties/${did}`, tok(outsider))
    expect(detail.body.members[0]).toMatchObject({ profileId: head.profile.id, role: 'HEAD' })
    expect(JSON.stringify(detail.body)).not.toMatch(/balance|treasury|email/i)
    expect((await outsider.client.get(`/players/${head.profile.id}`, tok(outsider))).body.dynasty).toMatchObject({ id: did, role: 'HEAD' })
    const stats = await outsider.client.get('/world/stats', tok(outsider))
    expect(stats.body.dynasties).toBe(await prisma.dynasty.count({ where: { status: 'ACTIVE' } }))
  })
})
