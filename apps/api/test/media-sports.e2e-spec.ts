// Medya ve spor: kuruluş, kadro, haber akışı (taslak → onay → yayın), manşet, okunma, tepki, yorum, abonelik, reklam,
// kişisel veri engeli, şikâyet → otomatik gizleme → itiraz → moderatör kararı; kulüp, yönetim kurulu, transferler
// (serbest + bonservisli), antrenman, taraftar, sponsorluk, lig kaydı, maç günü, hükmen sonuç, şampiyonluk.
// Gerçek API + PostgreSQL + Redis. Defter tutarlılığı her bölüm sonunda denetlenir.
import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { CLUB_FOUNDING_FEE, CONTENT_REPORT_HIDE_THRESHOLD, HIDDEN_ARTICLE_REPUTATION_PENALTY, MEDIA_FOUNDING_FEE, SPORT_INFO, TRAIN_GAIN } from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'
import { SportsService } from '../src/sports/sports.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let sports: SportsService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
  sports = app.get(SportsService)
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const key = () => randomUUID()
const rnd = () => Math.random().toString(36).slice(2, 8)
const acc = (c: Citizen) => prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })
const balance = async (c: Citizen) => (await acc(c)).balance
const treasury = async () => (await prisma.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' } })).balance
const obal = async (id: string) => (await prisma.account.findUniqueOrThrow({ where: { mediaOutletId_kind: { mediaOutletId: id, kind: 'MAIN' } } })).balance
const cbal = async (id: string) => (await prisma.account.findUniqueOrThrow({ where: { sportsClubId_kind: { sportsClubId: id, kind: 'MAIN' } } })).balance

async function fund(c: Citizen, amount: bigint) {
  const mint = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
  const a = await acc(c)
  await prisma.$transaction((tx) => ledger.post(tx, { type: 'ADMIN_ADJUSTMENT', idempotencyKey: `test-fund:${randomUUID()}`, description: 'test', lines: [{ accountId: mint.id, amount: -amount }, { accountId: a.id, amount }] }))
}
async function ledgerOk() {
  expect((await ledger.health()).ok).toBe(true)
}
async function outlet(c: Citizen, extra: Record<string, unknown> = {}) {
  const r = await c.client.post('/media/outlets', { name: `Haber ${rnd()}`, type: 'NEWSPAPER', description: 'Test', capital: 1000, idempotencyKey: key(), ...extra }, tok(c))
  if (r.status !== 201) throw new Error(`kuruluş başarısız: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body as { id: string; name: string }
}
const article = (title = `Haber başlığı ${rnd()}`) => ({ title, summary: 'Kısa özet', body: 'Bu, en az yirmi karakterden oluşan bir haber metnidir. Şehirde bugün önemli gelişmeler yaşandı.', category: 'AGENDA' })
async function club(c: Citizen, sport = 'BASKETBALL', budget = 3000) {
  const r = await c.client.post('/sports/clubs', { name: `Kulüp ${rnd()}`, sport, description: 'Test', budget, idempotencyKey: key() }, tok(c))
  if (r.status !== 201) throw new Error(`kulüp başarısız: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body as { id: string; name: string }
}

// ===========================================================================
// MEDYA
// ===========================================================================

describe('Medya kuruluşu', () => {
  it('kuruluş harcı hazineye, sermaye kasaya; aynı anahtar ikinci kez kurmaz; ad benzersiz', async () => {
    const a = await registerCitizen(app)
    await fund(a, 5000n)
    const b0 = await balance(a)
    const t0 = await treasury()
    const k = key()
    const name = `Sabah ${rnd()}`
    const r = await a.client.post('/media/outlets', { name, type: 'TV', capital: 800, idempotencyKey: k }, tok(a))
    expect(r.status).toBe(201)
    expect(r.body.viewer.isOwner).toBe(true)
    expect(r.body.treasury.balance).toBe('800')
    const again = await a.client.post('/media/outlets', { name, type: 'TV', capital: 800, idempotencyKey: k }, tok(a))
    expect(again.body.id).toBe(r.body.id)
    expect(b0 - (await balance(a))).toBe(BigInt(MEDIA_FOUNDING_FEE + 800))
    expect((await treasury()) - t0).toBe(BigInt(MEDIA_FOUNDING_FEE))
    const dup = await a.client.post('/media/outlets', { name: name.toLowerCase(), type: 'TV', capital: 800, idempotencyKey: key() }, tok(a))
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('NAME_TAKEN')
    const poor = await registerCitizen(app)
    const p = await poor.client.post('/media/outlets', { name: `Yoksul ${rnd()}`, type: 'TV', capital: 1_000_000, idempotencyKey: key() }, tok(poor))
    expect(p.status).toBe(422)
    expect(p.body.error.code).toBe('INSUFFICIENT_FUNDS')
    // Başkası kasayı görmez
    const view = await poor.client.get(`/media/outlets/${r.body.id}`, tok(poor))
    expect(view.body.treasury).toBeNull()
    await ledgerOk()
  })

  it('kadro daveti, kabul, haber akışı: yazar gönderir, editör yayımlar; abonelere bildirim; manşet tek', async () => {
    const owner = await registerCitizen(app)
    const writer = await registerCitizen(app)
    const editor = await registerCitizen(app)
    const reader = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    // davetsiz yazamaz
    expect((await writer.client.post(`/media/outlets/${o.id}/articles`, article(), tok(writer))).status).toBe(403)
    expect((await owner.client.post(`/media/outlets/${o.id}/staff`, { username: writer.profile.username, role: 'WRITER' }, tok(owner))).status).toBe(201)
    expect((await owner.client.post(`/media/outlets/${o.id}/staff`, { username: editor.profile.username, role: 'EDITOR' }, tok(owner))).status).toBe(201)
    expect((await writer.client.post(`/media/outlets/${o.id}/articles`, article(), tok(writer))).status).toBe(403)
    expect((await writer.client.post(`/media/outlets/${o.id}/invite/accept`, {}, tok(writer))).status).toBe(200)
    expect((await editor.client.post(`/media/outlets/${o.id}/invite/accept`, {}, tok(editor))).status).toBe(200)
    // okur takip eder (ücretsiz)
    const f = await reader.client.post(`/media/outlets/${o.id}/subscribe`, { idempotencyKey: key() }, tok(reader))
    expect(f.status).toBe(200)
    expect(f.body.viewer.subscribed).toBe(true)
    expect(f.body.subscribers).toBe(1)

    const d = await writer.client.post(`/media/outlets/${o.id}/articles`, article('Belediye yeni park açtı'), tok(writer))
    expect(d.status).toBe(201)
    expect(d.body.status).toBe('DRAFT')
    // taslak dışarıdan görünmez
    expect((await reader.client.get(`/media/articles/${d.body.id}`, tok(reader))).status).toBe(404)
    // yazar kendi yayımlayamaz
    expect((await writer.client.post(`/media/articles/${d.body.id}/publish`, {}, tok(writer))).status).toBe(403)
    // editör taslağı (gönderilmeden) yayımlayamaz
    expect((await editor.client.post(`/media/articles/${d.body.id}/publish`, {}, tok(editor))).body.error.code).toBe('NOT_PUBLISHABLE')
    expect((await writer.client.post(`/media/articles/${d.body.id}/submit`, {}, tok(writer))).body.status).toBe('SUBMITTED')
    const queue = await editor.client.get(`/media/outlets/${o.id}/articles?status=SUBMITTED`, tok(editor))
    expect(queue.body.map((x: { id: string }) => x.id)).toContain(d.body.id)
    expect((await reader.client.get(`/media/outlets/${o.id}/articles?status=SUBMITTED`, tok(reader))).status).toBe(403)
    // geri çevir → düzenle → tekrar gönder → yayımla
    const rej = await editor.client.post(`/media/articles/${d.body.id}/reject`, { note: 'Kaynak ekleyin' }, tok(editor))
    expect(rej.body.status).toBe('REJECTED')
    expect(rej.body.rejectNote).toBe('Kaynak ekleyin')
    expect((await writer.client.patch(`/media/articles/${d.body.id}`, article('Belediye yeni park açtı (güncel)'), tok(writer))).body.status).toBe('DRAFT')
    await writer.client.post(`/media/articles/${d.body.id}/submit`, {}, tok(writer))
    const pub = await editor.client.post(`/media/articles/${d.body.id}/publish`, {}, tok(editor))
    expect(pub.body.status).toBe('PUBLISHED')
    const notes = await prisma.notification.findMany({ where: { userId: reader.user.id, kind: 'media.new_article' } })
    expect(notes).toHaveLength(1)
    // akışta görünür
    const feed = await reader.client.get('/media/feed', tok(reader))
    expect(feed.body.map((x: { id: string }) => x.id)).toContain(d.body.id)
    // sahip kendi haberini doğrudan yayımlar; manşet tek haber
    const own = await owner.client.post(`/media/outlets/${o.id}/articles`, article(), tok(owner))
    expect((await owner.client.post(`/media/articles/${own.body.id}/publish`, {}, tok(owner))).body.status).toBe('PUBLISHED')
    expect((await editor.client.post(`/media/articles/${d.body.id}/headline`, {}, tok(editor))).body.headline).toBe(true)
    expect((await owner.client.post(`/media/articles/${own.body.id}/headline`, {}, tok(owner))).body.headline).toBe(true)
    expect(await prisma.article.count({ where: { outletId: o.id, headline: true } })).toBe(1)
    const det = await reader.client.get(`/media/outlets/${o.id}`, tok(reader))
    expect(det.body.headline.id).toBe(own.body.id)
    expect(det.body.staff).toHaveLength(2)
    // yayından kaldırma manşeti de indirir
    expect((await owner.client.post(`/media/articles/${own.body.id}/retract`, {}, tok(owner))).body.status).toBe('RETRACTED')
    expect(await prisma.article.count({ where: { outletId: o.id, headline: true } })).toBe(0)
  })

  it('okunma tekil sayılır; tepki tek ve değiştirilebilir; yorum (aynı istemci kimliği tek kez)', async () => {
    const owner = await registerCitizen(app)
    const r1 = await registerCitizen(app)
    const r2 = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    const a = await owner.client.post(`/media/outlets/${o.id}/articles`, article(), tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/publish`, {}, tok(owner))
    await r1.client.get(`/media/articles/${a.body.id}`, tok(r1))
    await r1.client.get(`/media/articles/${a.body.id}`, tok(r1))
    const v = await r2.client.get(`/media/articles/${a.body.id}`, tok(r2))
    expect(v.body.reads).toBe(3) // sahip yayımlarken okudu + r1 + r2
    expect((await r1.client.post(`/media/articles/${a.body.id}/react`, { reaction: 'LIKE' }, tok(r1))).body.reactions.LIKE).toBe(1)
    const ch = await r1.client.post(`/media/articles/${a.body.id}/react`, { reaction: 'ANGRY' }, tok(r1))
    expect(ch.body.reactions).toMatchObject({ LIKE: 0, ANGRY: 1 })
    expect((await r1.client.post(`/media/articles/${a.body.id}/react`, { reaction: null }, tok(r1))).body.reactions.ANGRY).toBe(0)
    const cid = randomUUID()
    await r1.client.post(`/media/articles/${a.body.id}/comments`, { body: 'Güzel haber', clientId: cid }, tok(r1))
    const again = await r1.client.post(`/media/articles/${a.body.id}/comments`, { body: 'Güzel haber', clientId: cid }, tok(r1))
    expect(again.status).toBe(201)
    expect(again.body).toHaveLength(1)
    expect(again.body[0].mine).toBe(true)
    expect((await r2.client.get(`/media/articles/${a.body.id}/comments`, tok(r2))).body[0].mine).toBe(false)
    expect((await r2.client.del(`/media/comments/${again.body[0].id}`, tok(r2))).status).toBe(404)
    expect((await r1.client.del(`/media/comments/${again.body[0].id}`, tok(r1))).status).toBe(200)
    expect((await r2.client.get(`/media/articles/${a.body.id}/comments`, tok(r2))).body).toHaveLength(0)
  })

  it('kişisel veri içeren haber ve yorum reddedilir', async () => {
    const owner = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    const bad = await owner.client.post(`/media/outlets/${o.id}/articles`, { ...article(), body: 'Bu kişinin telefonu 0532 123 45 67, herkes arasın lütfen.' }, tok(owner))
    expect(bad.status).toBe(422)
    expect(bad.body.error.code).toBe('PERSONAL_DATA')
    const bad2 = await owner.client.post(`/media/outlets/${o.id}/articles`, { ...article(), title: 'İletişim: x@y.com adresi' }, tok(owner))
    expect(bad2.body.error.code).toBe('PERSONAL_DATA')
    const a = await owner.client.post(`/media/outlets/${o.id}/articles`, article(), tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/publish`, {}, tok(owner))
    const c = await owner.client.post(`/media/articles/${a.body.id}/comments`, { body: 'T.C. no: 12345678901', clientId: randomUUID() }, tok(owner))
    expect(c.status).toBe(422)
  })

  it('ücretli abonelik: ücret kasaya, vergi hazineye, aboneye özel haber kilidi açılır; süre uzar', async () => {
    const owner = await registerCitizen(app)
    const reader = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    expect((await reader.client.patch(`/media/outlets/${o.id}`, { subscriptionPrice: 100 }, tok(reader))).status).toBe(403)
    expect((await owner.client.patch(`/media/outlets/${o.id}`, { subscriptionPrice: 100 }, tok(owner))).body.subscriptionPrice).toBe('100')
    const a = await owner.client.post(`/media/outlets/${o.id}/articles`, { ...article(), subscribersOnly: true }, tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/publish`, {}, tok(owner))
    const locked = await reader.client.get(`/media/articles/${a.body.id}`, tok(reader))
    expect(locked.body.locked).toBe(true)
    expect(locked.body.body).toBeNull()
    expect((await reader.client.post(`/media/articles/${a.body.id}/react`, { reaction: 'LIKE' }, tok(reader))).status).toBe(403)
    const b0 = await balance(reader)
    const k0 = await obal(o.id)
    const t0 = await treasury()
    const k = key()
    const s = await reader.client.post(`/media/outlets/${o.id}/subscribe`, { idempotencyKey: k }, tok(reader))
    expect(s.status).toBe(200)
    expect(s.body.viewer.subscribed).toBe(true)
    await reader.client.post(`/media/outlets/${o.id}/subscribe`, { idempotencyKey: k }, tok(reader)) // tekrar: işlem yok
    expect(b0 - (await balance(reader))).toBe(101n)
    expect((await obal(o.id)) - k0).toBe(100n)
    expect((await treasury()) - t0).toBe(1n)
    const open = await reader.client.get(`/media/articles/${a.body.id}`, tok(reader))
    expect(open.body.locked).toBe(false)
    expect(open.body.body).toContain('yirmi karakter')
    const end1 = new Date(s.body.viewer.subscriptionEndsAt).getTime()
    const s2 = await reader.client.post(`/media/outlets/${o.id}/subscribe`, { idempotencyKey: key() }, tok(reader))
    expect(new Date(s2.body.viewer.subscriptionEndsAt).getTime() - end1).toBe(7 * 86_400_000)
    await ledgerOk()
  })

  it('reklam: şirket adına; reklam kapalıysa reddedilir; ödeme kuruluş kasasına; yayında görünür', async () => {
    const owner = await registerCitizen(app)
    const ceo = await registerCitizen(app)
    await fund(owner, 5000n)
    await fund(ceo, 10_000n)
    const o = await outlet(owner)
    const co = await ceo.client.post('/companies', { name: `Reklamcı ${rnd()}`, sector: 'TRADE', capital: 3000, idempotencyKey: key() }, tok(ceo))
    const closed = await ceo.client.post(`/media/outlets/${o.id}/ads`, { text: 'En iyi ürünler bizde!', days: 2, asCompanyId: co.body.id, idempotencyKey: key() }, tok(ceo))
    expect(closed.body.error.code).toBe('ADS_CLOSED')
    await owner.client.patch(`/media/outlets/${o.id}`, { adPricePerDay: 200 }, tok(owner))
    const stranger = await registerCitizen(app)
    expect((await stranger.client.post(`/media/outlets/${o.id}/ads`, { text: 'Sahte reklam metni', days: 1, asCompanyId: co.body.id, idempotencyKey: key() }, tok(stranger))).status).toBe(403)
    const c0 = (await prisma.account.findUniqueOrThrow({ where: { companyId_kind: { companyId: co.body.id, kind: 'MAIN' } } })).balance
    const k0 = await obal(o.id)
    const ad = await ceo.client.post(`/media/outlets/${o.id}/ads`, { text: 'En iyi ürünler bizde!', days: 2, asCompanyId: co.body.id, idempotencyKey: key() }, tok(ceo))
    expect(ad.status).toBe(201)
    expect(ad.body.ads[0]).toMatchObject({ text: 'En iyi ürünler bizde!', amount: '400', buyer: { type: 'COMPANY' } })
    expect((await obal(o.id)) - k0).toBe(400n)
    expect(c0 - (await prisma.account.findUniqueOrThrow({ where: { companyId_kind: { companyId: co.body.id, kind: 'MAIN' } } })).balance).toBe(404n)
    await ledgerOk()
  })

  it('kasadan ödeme yalnızca sahip, yalnızca kadroya; gelir vergisi kesilir', async () => {
    const owner = await registerCitizen(app)
    const writer = await registerCitizen(app)
    const other = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    await owner.client.post(`/media/outlets/${o.id}/staff`, { username: writer.profile.username, role: 'WRITER' }, tok(owner))
    const notYet = await owner.client.post(`/media/outlets/${o.id}/payout`, { to: writer.profile.username, amount: 100, idempotencyKey: key() }, tok(owner))
    expect(notYet.body.error.code).toBe('NOT_STAFF')
    await writer.client.post(`/media/outlets/${o.id}/invite/accept`, {}, tok(writer))
    expect((await writer.client.post(`/media/outlets/${o.id}/payout`, { to: writer.profile.username, amount: 100, idempotencyKey: key() }, tok(writer))).status).toBe(403)
    expect((await owner.client.post(`/media/outlets/${o.id}/payout`, { to: other.profile.username, amount: 100, idempotencyKey: key() }, tok(owner))).body.error.code).toBe('NOT_STAFF')
    const w0 = await balance(writer)
    const r = await owner.client.post(`/media/outlets/${o.id}/payout`, { to: writer.profile.username, amount: 200, idempotencyKey: key() }, tok(owner))
    expect(r.status).toBe(201)
    expect((await balance(writer)) - w0).toBe(190n) // %5 gelir vergisi
    expect((await owner.client.post(`/media/outlets/${o.id}/payout`, { to: writer.profile.username, amount: 999_999, idempotencyKey: key() }, tok(owner))).body.error.code).toBe('INSUFFICIENT_FUNDS')
    await ledgerOk()
  })

  it('şikâyet eşiği haberi gizler, itibar düşer, medya krizi gündeme düşer; itiraz → moderatör geri yayımlar', async () => {
    const owner = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    const a = await owner.client.post(`/media/outlets/${o.id}/articles`, article(), tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/publish`, {}, tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/headline`, {}, tok(owner))
    expect((await owner.client.post(`/media/articles/${a.body.id}/report`, { reason: 'SPAM' }, tok(owner))).body.error.code).toBe('OWN_CONTENT')
    const reporters = await Promise.all(Array.from({ length: CONTENT_REPORT_HIDE_THRESHOLD }, () => registerCitizen(app)))
    for (const [i, r] of reporters.entries()) {
      const res = await r.client.post(`/media/articles/${a.body.id}/report`, { reason: 'ABUSE', note: 'hakaret' }, tok(r))
      expect(res.status).toBe(201)
      expect(res.body.hidden).toBe(i === CONTENT_REPORT_HIDE_THRESHOLD - 1)
    }
    expect((await reporters[0]!.client.post(`/media/articles/${a.body.id}/report`, { reason: 'ABUSE' }, tok(reporters[0]!))).body.error.code).toBe('ALREADY_REPORTED')
    const row = await prisma.article.findUniqueOrThrow({ where: { id: a.body.id } })
    expect(row).toMatchObject({ status: 'HIDDEN', hiddenReason: 'REPORTED', headline: false })
    expect((await prisma.mediaOutlet.findUniqueOrThrow({ where: { id: o.id } })).reputation).toBe(50 - HIDDEN_ARTICLE_REPUTATION_PENALTY)
    expect(await prisma.historyEvent.count({ where: { kind: 'media.crisis', title: { contains: o.name } } })).toBe(1)
    expect((await reporters[0]!.client.get(`/media/articles/${a.body.id}`, tok(reporters[0]!))).status).toBe(404)
    // yazar görür, itiraz eder (bir kez)
    const mine = await owner.client.get(`/media/articles/${a.body.id}`, tok(owner))
    expect(mine.body.viewer.canAppeal).toBe(true)
    expect((await owner.client.post(`/media/articles/${a.body.id}/appeal`, { note: 'Haber doğru ve kaynaklı.' }, tok(owner))).status).toBe(201)
    expect((await owner.client.post(`/media/articles/${a.body.id}/appeal`, { note: 'Haber doğru ve kaynaklı.' }, tok(owner))).body.error.code).toBe('CANNOT_APPEAL')
    // oyuncu moderasyon kuyruğunu göremez
    expect((await owner.client.get('/moderation/queue', tok(owner))).status).toBe(403)
    const mod = await registerCitizen(app)
    await prisma.user.update({ where: { id: mod.user.id }, data: { role: 'MODERATOR' } })
    const q = await mod.client.get('/moderation/queue', tok(mod))
    const item = q.body.find((x: { id: string }) => x.id === a.body.id)
    expect(item).toMatchObject({ type: 'ARTICLE', hidden: true, appeal: { note: 'Haber doğru ve kaynaklı.' } })
    expect(item.reports).toHaveLength(CONTENT_REPORT_HIDE_THRESHOLD)
    const d = await mod.client.post(`/moderation/ARTICLE/${a.body.id}/decide`, { decision: 'RESTORE', note: 'Kurallara uygun' }, tok(mod))
    expect(d.status).toBe(200)
    expect(await prisma.article.findUniqueOrThrow({ where: { id: a.body.id } })).toMatchObject({ status: 'PUBLISHED', appealStatus: 'ACCEPTED', hiddenAt: null })
    expect((await prisma.mediaOutlet.findUniqueOrThrow({ where: { id: o.id } })).reputation).toBe(50)
    expect(await prisma.contentReport.count({ where: { articleId: a.body.id, status: 'DISMISSED' } })).toBe(CONTENT_REPORT_HIDE_THRESHOLD)
    expect((await mod.client.get('/moderation/queue', tok(mod))).body.find((x: { id: string }) => x.id === a.body.id)).toBeUndefined()
    // moderatör doğrudan gizleyebilir
    const r = await registerCitizen(app)
    await r.client.post(`/media/articles/${a.body.id}/report`, { reason: 'ILLEGAL' }, tok(r))
    await mod.client.post(`/moderation/ARTICLE/${a.body.id}/decide`, { decision: 'HIDE' }, tok(mod))
    expect(await prisma.article.findUniqueOrThrow({ where: { id: a.body.id } })).toMatchObject({ status: 'HIDDEN', hiddenReason: 'MODERATOR' })
    expect((await mod.client.post('/moderation/CHAT/abc/decide', { decision: 'HIDE' }, tok(mod))).status).toBe(400)
  })

  it('yorum şikâyetle gizlenir; yazar itiraz eder; moderatör itirazı reddeder', async () => {
    const owner = await registerCitizen(app)
    const troll = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    const a = await owner.client.post(`/media/outlets/${o.id}/articles`, article(), tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/publish`, {}, tok(owner))
    const cs = await troll.client.post(`/media/articles/${a.body.id}/comments`, { body: 'Kaba bir yorum', clientId: randomUUID() }, tok(troll))
    const cid = cs.body[0].id
    for (let i = 0; i < CONTENT_REPORT_HIDE_THRESHOLD; i++) {
      const r = await registerCitizen(app)
      await r.client.post(`/media/comments/${cid}/report`, { reason: 'ABUSE' }, tok(r))
    }
    expect((await owner.client.get(`/media/articles/${a.body.id}/comments`, tok(owner))).body).toHaveLength(0)
    const own = await troll.client.get(`/media/articles/${a.body.id}/comments`, tok(troll))
    expect(own.body[0]).toMatchObject({ hidden: true, canAppeal: true })
    expect((await troll.client.post(`/media/comments/${cid}/appeal`, { note: 'Kaba değildi, eleştiriydi.' }, tok(troll))).status).toBe(201)
    const mod = await registerCitizen(app)
    await prisma.user.update({ where: { id: mod.user.id }, data: { role: 'ADMIN' } })
    await mod.client.post(`/moderation/COMMENT/${cid}/decide`, { decision: 'HIDE', note: 'Hakaret içeriyor' }, tok(mod))
    expect(await prisma.articleComment.findUniqueOrThrow({ where: { id: cid } })).toMatchObject({ appealStatus: 'REJECTED', hiddenReason: 'REPORTED' })
  })

  it('sıralama etki puanına göre; ana sayfada son haberler', async () => {
    const owner = await registerCitizen(app)
    await fund(owner, 5000n)
    const o = await outlet(owner)
    const title = `Son dakika ${rnd()}`
    const a = await owner.client.post(`/media/outlets/${o.id}/articles`, article(title), tok(owner))
    await owner.client.post(`/media/articles/${a.body.id}/publish`, {}, tok(owner))
    const list = await owner.client.get('/media/outlets', tok(owner))
    const scores = list.body.map((x: { influence: number }) => x.influence)
    expect([...scores].sort((x: number, y: number) => y - x)).toEqual(scores)
    const home = await owner.client.get('/home', tok(owner))
    expect(home.body.latestNews[0].title).toBe(title)
    expect(home.body.stats.outlets).toBeGreaterThan(0)
    const mine = await owner.client.get('/media/mine', tok(owner))
    expect(mine.body.owned.map((x: { id: string }) => x.id)).toContain(o.id)
  })
})

// ===========================================================================
// SPOR
// ===========================================================================

describe('Spor kulübü', () => {
  it('kuruluş: harç hazineye, bütçe kulübe; kadro boş ve açıkça eksik; oyuncu tek kulübün başkanı', async () => {
    const p = await registerCitizen(app)
    await fund(p, 10_000n)
    const t0 = await treasury()
    const c = await club(p, 'FOOTBALL', 2000)
    const r = await p.client.get(`/sports/clubs/${c.id}`, tok(p))
    expect(r.body).toMatchObject({ athletes: 0, squadTarget: SPORT_INFO.FOOTBALL.squad, emptySlots: SPORT_INFO.FOOTBALL.squad, strength: 0 })
    expect(r.body.squad).toHaveLength(0)
    expect(r.body.viewer.isPresident).toBe(true)
    expect(r.body.budget.balance).toBe('2000')
    expect((await treasury()) - t0).toBe(BigInt(CLUB_FOUNDING_FEE))
    const second = await p.client.post('/sports/clubs', { name: `İkinci ${rnd()}`, sport: 'BASKETBALL', budget: 500, idempotencyKey: key() }, tok(p))
    expect(second.body.error.code).toBe('ALREADY_PRESIDENT')
    await ledgerOk()
  })

  it('yönetim kurulu daveti; serbest oyuncu transferi (imza ücreti vergili); antrenman bekleme süresi', async () => {
    const pres = await registerCitizen(app)
    const board = await registerCitizen(app)
    const athlete = await registerCitizen(app)
    await fund(pres, 10_000n)
    const c = await club(pres, 'BASKETBALL', 3000)
    await pres.client.post(`/sports/clubs/${c.id}/board`, { username: board.profile.username }, tok(pres))
    expect((await board.client.post(`/sports/clubs/${c.id}/transfers`, { username: athlete.profile.username, signingFee: 100, contractDays: 14 }, tok(board))).status).toBe(403)
    expect((await board.client.post(`/sports/clubs/${c.id}/board/accept`, {}, tok(board))).body.viewer.role).toBe('BOARD')
    // bonservis serbest oyuncu için olamaz
    const bad = await board.client.post(`/sports/clubs/${c.id}/transfers`, { username: athlete.profile.username, signingFee: 100, transferFee: 50, contractDays: 14 }, tok(board))
    expect(bad.body.error.code).toBe('NO_SELLER')
    const off = await board.client.post(`/sports/clubs/${c.id}/transfers`, { username: athlete.profile.username, signingFee: 400, contractDays: 14 }, tok(board))
    expect(off.status).toBe(201)
    expect(off.body.viewer.canCancel).toBe(true)
    expect((await board.client.post(`/sports/clubs/${c.id}/transfers`, { username: athlete.profile.username, signingFee: 1, contractDays: 14 }, tok(board))).body.error.code).toBe('OFFER_EXISTS')
    const view = await athlete.client.get(`/sports/transfers/${off.body.id}`, tok(athlete))
    expect(view.body.viewer.canAcceptAsPlayer).toBe(true)
    expect((await pres.client.post(`/sports/transfers/${off.body.id}/accept`, {}, tok(pres))).status).toBe(403)
    const a0 = await balance(athlete)
    const k0 = await cbal(c.id)
    const acc1 = await athlete.client.post(`/sports/transfers/${off.body.id}/accept`, {}, tok(athlete))
    expect(acc1.body.status).toBe('COMPLETED')
    expect((await balance(athlete)) - a0).toBe(380n)
    expect(k0 - (await cbal(c.id))).toBe(400n)
    const d = await athlete.client.get(`/sports/clubs/${c.id}`, tok(athlete))
    expect(d.body).toMatchObject({ athletes: 1, emptySlots: SPORT_INFO.BASKETBALL.squad - 1 })
    expect(d.body.squad[0]).toMatchObject({ form: 50 })
    expect(d.body.strength).toBe(10) // 50/5
    const tr = await athlete.client.post('/sports/train', {}, tok(athlete))
    expect(tr.body.form).toBe(50 + TRAIN_GAIN)
    expect((await athlete.client.post('/sports/train', {}, tok(athlete))).body.error.code).toBe('TRAIN_COOLDOWN')
    expect((await board.client.post('/sports/train', {}, tok(board))).status).toBe(404)
    expect(await prisma.historyEvent.count({ where: { kind: 'club.transfer', actorProfileId: athlete.profile.id } })).toBe(1)
    await ledgerOk()
  })

  it('bonservisli transfer: oyuncu ve satıcı başkan onayı; bonservis satıcıya, vergi hazineye; diğer teklifler düşer', async () => {
    const presA = await registerCitizen(app)
    const presB = await registerCitizen(app)
    const presC = await registerCitizen(app)
    const star = await registerCitizen(app)
    await fund(presA, 10_000n)
    await fund(presB, 10_000n)
    await fund(presC, 10_000n)
    const A = await club(presA, 'VOLLEYBALL', 3000)
    const B = await club(presB, 'VOLLEYBALL', 3000)
    const C = await club(presC, 'VOLLEYBALL', 3000)
    const o1 = await presA.client.post(`/sports/clubs/${A.id}/transfers`, { username: star.profile.username, signingFee: 0, contractDays: 30 }, tok(presA))
    await star.client.post(`/sports/transfers/${o1.body.id}/accept`, {}, tok(star))
    // B ve C teklif yapar
    const o2 = await presB.client.post(`/sports/clubs/${B.id}/transfers`, { username: star.profile.username, signingFee: 200, transferFee: 1000, contractDays: 20 }, tok(presB))
    expect(o2.body.fromClub.id).toBe(A.id)
    const o3 = await presC.client.post(`/sports/clubs/${C.id}/transfers`, { username: star.profile.username, signingFee: 100, transferFee: 500, contractDays: 20 }, tok(presC))
    expect(o3.status).toBe(201)
    // yalnız oyuncu onayı yetmez
    const p1 = await star.client.post(`/sports/transfers/${o2.body.id}/accept`, {}, tok(star))
    expect(p1.body).toMatchObject({ status: 'PROPOSED', playerAccepted: true, sellerAccepted: false })
    const sellerView = await presA.client.get(`/sports/transfers/${o2.body.id}`, tok(presA))
    expect(sellerView.body.viewer.canAcceptAsSeller).toBe(true)
    const a0 = await cbal(A.id)
    const b0 = await cbal(B.id)
    const t0 = await treasury()
    const done = await presA.client.post(`/sports/transfers/${o2.body.id}/accept`, {}, tok(presA))
    expect(done.body.status).toBe('COMPLETED')
    expect((await cbal(A.id)) - a0).toBe(1000n)
    expect(b0 - (await cbal(B.id))).toBe(1000n + 10n + 200n)
    expect((await treasury()) - t0).toBe(10n + 10n) // bonservis aktarım vergisi + imza ücreti gelir vergisi
    expect((await prisma.sportsTransfer.findUniqueOrThrow({ where: { id: o3.body.id } })).status).toBe('CANCELLED')
    const members = await prisma.sportsMember.findMany({ where: { playerId: star.profile.id } })
    expect(members).toHaveLength(1)
    expect(members[0]!.clubId).toBe(B.id)
    // sporcu kendi ayrılabilir
    expect((await star.client.del(`/sports/clubs/${B.id}/members/${star.profile.id}`, tok(star))).status).toBe(200)
    expect(await prisma.sportsMember.count({ where: { playerId: star.profile.id } })).toBe(0)
    // başkan ayrılamaz
    expect((await presB.client.del(`/sports/clubs/${B.id}/members/${presB.profile.id}`, tok(presB))).body.error.code).toBe('PRESIDENT')
    await ledgerOk()
  })

  it('reddetme, geri çekme, süre dolumu; bütçe yetmezse teklif kabul edilmez', async () => {
    const pres = await registerCitizen(app)
    const p1 = await registerCitizen(app)
    const p2 = await registerCitizen(app)
    await fund(pres, 10_000n)
    const c = await club(pres, 'MOTORSPORT', 600)
    expect((await pres.client.post(`/sports/clubs/${c.id}/transfers`, { username: p1.profile.username, signingFee: 5000, contractDays: 10 }, tok(pres))).body.error.code).toBe('INSUFFICIENT_FUNDS')
    const o1 = await pres.client.post(`/sports/clubs/${c.id}/transfers`, { username: p1.profile.username, signingFee: 100, contractDays: 10 }, tok(pres))
    expect((await p1.client.post(`/sports/transfers/${o1.body.id}/decline`, {}, tok(p1))).body.status).toBe('DECLINED')
    const o2 = await pres.client.post(`/sports/clubs/${c.id}/transfers`, { username: p1.profile.username, signingFee: 100, contractDays: 10 }, tok(pres))
    expect((await pres.client.post(`/sports/transfers/${o2.body.id}/cancel`, {}, tok(pres))).body.status).toBe('CANCELLED')
    const o3 = await pres.client.post(`/sports/clubs/${c.id}/transfers`, { username: p2.profile.username, signingFee: 100, contractDays: 10 }, tok(pres))
    await prisma.sportsTransfer.update({ where: { id: o3.body.id }, data: { expiresAt: new Date(Date.now() - 1000) } })
    expect((await p2.client.post(`/sports/transfers/${o3.body.id}/accept`, {}, tok(p2))).body.error.code).toBe('EXPIRED')
    await sports.sweep()
    expect((await prisma.sportsTransfer.findUniqueOrThrow({ where: { id: o3.body.id } })).status).toBe('EXPIRED')
    // sözleşme bitince sporcu kadrodan çıkar
    const o4 = await pres.client.post(`/sports/clubs/${c.id}/transfers`, { username: p2.profile.username, signingFee: 0, contractDays: 7 }, tok(pres))
    await p2.client.post(`/sports/transfers/${o4.body.id}/accept`, {}, tok(p2))
    await prisma.sportsMember.updateMany({ where: { playerId: p2.profile.id }, data: { contractEndsAt: new Date(Date.now() - 1000) } })
    await sports.sweep()
    expect(await prisma.sportsMember.count({ where: { playerId: p2.profile.id } })).toBe(0)
  })

  it('taraftar: her spor dalında tek kulüp; sponsorluk şirket kasasından kulübe', async () => {
    const pres1 = await registerCitizen(app)
    const pres2 = await registerCitizen(app)
    const fan = await registerCitizen(app)
    const ceo = await registerCitizen(app)
    await fund(pres1, 10_000n)
    await fund(pres2, 10_000n)
    await fund(ceo, 10_000n)
    const c1 = await club(pres1, 'FOOTBALL')
    const c2 = await club(pres2, 'FOOTBALL')
    expect((await fan.client.post(`/sports/clubs/${c1.id}/fan`, {}, tok(fan))).body).toMatchObject({ fans: 1, viewer: { isFan: true } })
    const sw = await fan.client.post(`/sports/clubs/${c2.id}/fan`, {}, tok(fan))
    expect(sw.body.fans).toBe(1)
    expect((await fan.client.get(`/sports/clubs/${c1.id}`, tok(fan))).body).toMatchObject({ fans: 0, viewer: { isFan: false, fanOfOtherClub: { id: c2.id } } })
    const co = await ceo.client.post('/companies', { name: `Sponsor ${rnd()}`, sector: 'SPORTS', capital: 3000, idempotencyKey: key() }, tok(ceo))
    expect((await fan.client.post(`/sports/clubs/${c1.id}/sponsor`, { companyId: co.body.id, amount: 500, days: 10, label: 'Forma sponsoru', idempotencyKey: key() }, tok(fan))).status).toBe(403)
    const k0 = await cbal(c1.id)
    const s = await ceo.client.post(`/sports/clubs/${c1.id}/sponsor`, { companyId: co.body.id, amount: 500, days: 10, label: 'Forma sponsoru', idempotencyKey: key() }, tok(ceo))
    expect(s.status).toBe(201)
    expect(s.body.sponsors[0]).toMatchObject({ label: 'Forma sponsoru', amount: '500', company: { id: co.body.id } })
    expect((await cbal(c1.id)) - k0).toBe(500n)
    await ledgerOk()
  })

  it('lig: kayıt, maç günü (gerçek sporcularla), hükmen sonuç, puan tablosu, prestij, form erimesi, şampiyonluk', async () => {
    const presA = await registerCitizen(app)
    const presB = await registerCitizen(app)
    const presC = await registerCitizen(app)
    const ath = await registerCitizen(app)
    const ath2 = await registerCitizen(app)
    for (const p of [presA, presB, presC]) await fund(p, 10_000n)
    // Bu test için bu sezonun motor sporları ligini temiz tut
    const leagues = await presA.client.get('/sports/leagues', tok(presA))
    expect(leagues.body).toHaveLength(4)
    const moto = leagues.body.find((l: { sport: string }) => l.sport === 'MOTORSPORT')
    await prisma.sportsMatch.deleteMany({ where: { leagueId: moto.id } })
    await prisma.sportsLeagueEntry.deleteMany({ where: { leagueId: moto.id } })
    await prisma.sportsLeague.update({ where: { id: moto.id }, data: { round: 0, lastMatchdayAt: null } })
    const A = await club(presA, 'MOTORSPORT')
    const B = await club(presB, 'MOTORSPORT')
    const C = await club(presC, 'MOTORSPORT')
    for (const [p, c, a] of [[presA, A, ath], [presB, B, ath2]] as const) {
      const o = await p.client.post(`/sports/clubs/${c.id}/transfers`, { username: a.profile.username, signingFee: 0, contractDays: 30 }, tok(p))
      await a.client.post(`/sports/transfers/${o.body.id}/accept`, {}, tok(a))
    }
    // yanlış branştaki kulüp kaydolamaz
    const fb = await club(await (async () => { const x = await registerCitizen(app); await fund(x, 10_000n); return x })(), 'FOOTBALL')
    void fb
    const lv = await presA.client.get(`/sports/leagues/${moto.id}`, tok(presA))
    expect(lv.body.viewer.registrableClubs.map((x: { id: string }) => x.id)).toEqual([A.id])
    for (const [p, c] of [[presA, A], [presB, B], [presC, C]] as const) expect((await p.client.post(`/sports/leagues/${moto.id}/register`, { clubId: c.id }, tok(p))).status).toBe(201)
    expect((await presA.client.post(`/sports/leagues/${moto.id}/register`, { clubId: A.id }, tok(presA))).body.error.code).toBe('ALREADY_REGISTERED')
    // zamanı gelmeden oynanmaz
    expect(await sports.runDueMatchdays()).toBe(0)
    // üç maç günü (3 kulüp → her hafta biri bay)
    for (let i = 0; i < 3; i++) await sports.playMatchday(moto.id)
    const l = await presA.client.get(`/sports/leagues/${moto.id}`, tok(presA))
    expect(l.body.round).toBe(3)
    expect(l.body.matches).toHaveLength(3)
    for (const s of l.body.standings) expect(s.played).toBe(2)
    // C'nin sporcusu yok → hükmen yenilgi
    const cMatches = l.body.matches.filter((m: { home: { id: string }; away: { id: string } }) => m.home.id === C.id || m.away.id === C.id)
    expect(cMatches).toHaveLength(2)
    for (const m of cMatches) {
      expect(m.forfeit).toBe(true)
      expect(m.home.id === C.id ? m.homeScore : m.awayScore).toBe(0)
    }
    const cRow = l.body.standings.find((s: { club: { id: string } }) => s.club.id === C.id)
    expect(cRow).toMatchObject({ points: 0, lost: 2 })
    expect(l.body.standings[2].club.id).toBe(C.id)
    // A–B maçı gerçek simülasyon: puanlar 25/18 düzeninde
    const ab = l.body.matches.find((m: { forfeit: boolean }) => !m.forfeit)
    expect(ab.homeScore + ab.awayScore).toBe(86)
    // form erimesi: 3 maç gününde her sporcu 3 düştü
    expect((await prisma.sportsMember.findFirstOrThrow({ where: { playerId: ath.profile.id } })).form).toBe(47)
    expect(await prisma.historyEvent.count({ where: { kind: 'league.matchday', data: { path: ['leagueId'], equals: moto.id } } })).toBe(3)
    // şampiyonluk: sezon bitince lider şampiyon olur
    const leader = l.body.standings[0].club.id
    const p0 = (await prisma.sportsClub.findUniqueOrThrow({ where: { id: leader } })).prestige
    const champ = await sports.finishLeague(moto.id)
    expect(champ).toBe(leader)
    const cl = await prisma.sportsClub.findUniqueOrThrow({ where: { id: leader } })
    expect(cl.championships).toBe(1)
    expect(cl.prestige - p0).toBe(20)
    expect(await prisma.historyEvent.count({ where: { kind: 'club.champion', data: { path: ['clubId'], equals: leader } } })).toBe(1)
    expect((await presA.client.post(`/sports/leagues/${moto.id}/register`, { clubId: A.id }, tok(presA))).body.error.code).toBe('LEAGUE_FINISHED')
    expect(await sports.playMatchday(moto.id)).toBe(false)
  })
})
