// Şirketler: kuruluş, yönetim, ürün satışı ve kapasite, şirket işvereni ve maaş, hisse piyasası, devir,
// ortaklar kurulu kararları (kâr payı, genel müdür, tasfiye), ticari sözleşmeler (taksit, tamamlanma, ihlal).
// Gerçek API + PostgreSQL + Redis. Zaman, vade tarihleri geri alınarak simüle edilir.
import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { BREACH_REPUTATION_PENALTY, COMPANY_FOUNDING_FEE, COMPANY_TOTAL_SHARES, COMPLETION_REPUTATION_BONUS, STARTING_GRANT } from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'
import { PayrollService } from '../src/careers/payroll.service.js'
import { TradeContractsService } from '../src/companies/trade-contracts.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let payroll: PayrollService
let trade: TradeContractsService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
  payroll = app.get(PayrollService)
  trade = app.get(TradeContractsService)
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const key = () => randomUUID()
const DAY = 86_400_000
const rnd = () => Math.random().toString(36).slice(2, 8)

const acc = (c: Citizen) => prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })
const balance = async (c: Citizen) => (await acc(c)).balance
const treasury = async () => (await prisma.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' } })).balance
const cbalance = async (companyId: string) => (await prisma.account.findUniqueOrThrow({ where: { companyId_kind: { companyId, kind: 'MAIN' } } })).balance
const sharesOf = async (companyId: string, c: Citizen) => (await prisma.shareHolding.findUnique({ where: { companyId_holderId: { companyId, holderId: c.profile.id } } }))?.shares ?? 0

async function fund(c: Citizen, amount: bigint) {
  const mint = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
  const a = await acc(c)
  await prisma.$transaction((tx) => ledger.post(tx, { type: 'ADMIN_ADJUSTMENT', idempotencyKey: `test-fund:${randomUUID()}`, description: 'test', lines: [{ accountId: mint.id, amount: -amount }, { accountId: a.id, amount }] }))
}
/** Şirket kasasını boşaltır (test kurulumu: parayı başka bir vatandaşa aktarır). */
async function drainCompany(companyId: string, keep = 0n) {
  const sink = await registerCitizen(app)
  const from = await prisma.account.findUniqueOrThrow({ where: { companyId_kind: { companyId, kind: 'MAIN' } } })
  const amount = from.balance - keep
  if (amount > 0n) await prisma.$transaction(async (tx) => ledger.post(tx, { type: 'TRANSFER', idempotencyKey: `test-drain:${randomUUID()}`, description: 'test', lines: [{ accountId: from.id, amount: -amount }, { accountId: (await acc(sink)).id, amount }] }))
}
async function found(c: Citizen, capital = 2000, name = `Ticaret ${rnd()}`, sector = 'TRADE') {
  const r = await c.client.post('/companies', { name, sector, description: 'Test', capital, idempotencyKey: key() }, tok(c))
  if (r.status !== 201) throw new Error(`kuruluş başarısız: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body as { id: string; name: string }
}
async function product(c: Citizen, companyId: string, price = 100) {
  const r = await c.client.post(`/companies/${companyId}/products`, { name: 'Kereste', unit: 'ton', price }, tok(c))
  if (r.status !== 201) throw new Error(`ürün başarısız: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body.products.at(-1).id as string
}
async function rewindTrade(id: string, ms: number) {
  const c = await prisma.tradeContract.findUniqueOrThrow({ where: { id } })
  await prisma.tradeContract.update({ where: { id }, data: { nextDueAt: new Date(c.nextDueAt!.getTime() - ms) } })
}
async function hire(employer: Citizen, companyId: string, employee: Citizen, salary = 100) {
  const l = await employer.client.post('/careers/listings', { employerType: 'COMPANY', companyId, occupation: 'BUSINESSPERSON', title: 'Kâtip', dailySalary: salary, openings: 1 }, tok(employer))
  if (l.status !== 201) throw new Error(`ilan başarısız: ${l.status} ${JSON.stringify(l.body)}`)
  const ap = await employee.client.post(`/careers/listings/${l.body.id}/apply`, { message: '' }, tok(employee))
  await employer.client.post(`/careers/applications/${ap.body.id}/offer`, { note: '' }, tok(employer))
  const acc2 = await employee.client.post(`/careers/applications/${ap.body.id}/accept`, {}, tok(employee))
  if (acc2.status !== 201) throw new Error(`işe alım başarısız: ${acc2.status} ${JSON.stringify(acc2.body)}`)
  return acc2.body.contract.id as string
}
async function sell(c: Citizen, companyId: string, shares: number, pricePerShare: number) {
  const r = await c.client.post('/market/orders', { companyId, shares, pricePerShare }, tok(c))
  if (r.status !== 201) throw new Error(`emir başarısız: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body.orders.find((o: { mine: boolean }) => o.mine).id as string
}

describe('Kuruluş ve yönetim', () => {
  it('şirket kurulur: harç Devlet Hazinesi\'ne, sermaye şirket kasasına; kurucu tüm hisselerin sahibi ve genel müdür', async () => {
    const a = await registerCitizen(app)
    const t0 = await treasury()
    const c = await found(a, 3000)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - COMPANY_FOUNDING_FEE - 3000))
    expect((await treasury()) - t0).toBe(BigInt(COMPANY_FOUNDING_FEE))
    expect(await cbalance(c.id)).toBe(3000n)
    expect(c).toMatchObject({ sector: 'TRADE', totalShares: COMPANY_TOTAL_SHARES, reputation: 50, ceo: { id: a.profile.id }, treasury: { balance: '3000' }, viewer: { role: 'CEO', shares: 1000, controls: true } })
    expect(c).toHaveProperty('shareholders.0.percent', '%100')
    const ag = await a.client.get('/world/agenda', tok(a))
    expect(ag.body.some((e: { title: string }) => e.title === `${c.name} kuruldu`)).toBe(true)
    const mine = await a.client.get('/companies/mine', tok(a))
    expect(mine.body.managed[0]).toMatchObject({ id: c.id, role: 'CEO' })
    expect(mine.body.holdings[0]).toMatchObject({ id: c.id, shares: 1000, percent: '%100', listed: 0 })
  })

  it('aynı istek tekrar gelirse ikinci şirket kurulmaz ve para bir kez çekilir; ad benzersiz; bakiye yetersizse 422', async () => {
    const a = await registerCitizen(app)
    const k = key()
    const name = `Doğu Lojistik ${rnd()}`
    const body = { name, sector: 'LOGISTICS', capital: 1000, idempotencyKey: k }
    const [r1, r2] = await Promise.all([a.client.post('/companies', body, tok(a)), a.client.post('/companies', body, tok(a))])
    expect([r1.status, r2.status]).toEqual([201, 201])
    expect(r1.body.id).toBe(r2.body.id)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - COMPANY_FOUNDING_FEE - 1000))
    const b = await registerCitizen(app)
    const dup = await b.client.post('/companies', { ...body, name: name.toLocaleLowerCase('tr-TR'), idempotencyKey: key() }, tok(b))
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('NAME_TAKEN')
    const poor = await b.client.post('/companies', { name: `Fakir ${rnd()}`, sector: 'TRADE', capital: 9000, idempotencyKey: key() }, tok(b))
    expect(poor.status).toBe(422)
    expect(await balance(b)).toBe(BigInt(STARTING_GRANT))
  })

  it('kasa yalnız ortak ve yöneticilere görünür; dışarıdan sermaye konamaz; ortak sermaye koyabilir', async () => {
    const a = await registerCitizen(app)
    const o = await registerCitizen(app)
    const c = await found(a)
    const outside = await o.client.get(`/companies/${c.id}`, tok(o))
    expect(outside.body.treasury).toBeNull()
    expect(outside.body.viewer).toMatchObject({ role: null, shares: 0, canManage: false })
    expect((await o.client.post(`/companies/${c.id}/deposit`, { amount: 100, idempotencyKey: key() }, tok(o))).status).toBe(403)
    expect((await o.client.get(`/companies/${c.id}/report`, tok(o))).status).toBe(403)
    const d = await a.client.post(`/companies/${c.id}/deposit`, { amount: 500, idempotencyKey: key() }, tok(a))
    expect(d.body.treasury.balance).toBe('2500')
  })

  it('genel müdür yönetici atar; yönetici ürün ekler ama yönetici atayamaz; yönetici ayrılabilir', async () => {
    const a = await registerCitizen(app)
    const m = await registerCitizen(app)
    const x = await registerCitizen(app)
    const c = await found(a)
    expect((await m.client.post(`/companies/${c.id}/managers`, { username: x.profile.username }, tok(m))).status).toBe(403)
    const add = await a.client.post(`/companies/${c.id}/managers`, { username: m.profile.username }, tok(a))
    expect(add.body.managers.map((p: { id: string }) => p.id)).toEqual([m.profile.id])
    await product(m, c.id)
    expect((await m.client.post(`/companies/${c.id}/managers`, { username: x.profile.username }, tok(m))).status).toBe(403)
    const n = await m.client.get('/notifications', tok(m))
    expect(n.body.items.some((i: { kind: string }) => i.kind === 'company.manager')).toBe(true)
    const left = await m.client.del(`/companies/${c.id}/managers/${m.profile.id}`, tok(m))
    expect(left.body.managers).toEqual([])
    expect((await m.client.post(`/companies/${c.id}/products`, { name: 'Tahta', price: 5 }, tok(m))).status).toBe(403)
  })
})

describe('Ürün satışı ve kapasite', () => {
  it('alıcı bedel + %1 vergi öder, şirket bedeli alır; tekrar gelen istek ikinci kez satmaz; çalışansız kapasite 3', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const c = await found(a)
    const pid = await product(a, c.id, 200)
    const t0 = await treasury()
    const k = key()
    const r = await b.client.post(`/companies/products/${pid}/buy`, { quantity: 2, idempotencyKey: k }, tok(b))
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ quantity: 2, total: '400', tax: '4', buyer: { type: 'PLAYER', name: b.profile.username }, balance: String(STARTING_GRANT - 404) })
    const again = await b.client.post(`/companies/products/${pid}/buy`, { quantity: 2, idempotencyKey: k }, tok(b))
    expect(again.body.saleId).toBe(r.body.saleId)
    expect(await balance(b)).toBe(BigInt(STARTING_GRANT - 404))
    expect(await cbalance(c.id)).toBe(2400n)
    expect((await treasury()) - t0).toBe(4n)
    const over = await b.client.post(`/companies/products/${pid}/buy`, { quantity: 2, idempotencyKey: key() }, tok(b))
    expect(over.status).toBe(409)
    expect(over.body.error.code).toBe('CAPACITY_EXCEEDED')
    expect((await b.client.post(`/companies/products/${pid}/buy`, { quantity: 1, idempotencyKey: key() }, tok(b))).status).toBe(201)
    const own = await a.client.post(`/companies/products/${pid}/buy`, { quantity: 1, idempotencyKey: key() }, tok(a))
    expect(own.status).toBe(400)
    const d = await a.client.get(`/companies/${c.id}`, tok(a))
    expect(d.body.capacity).toMatchObject({ daily: 3, usedToday: 3 })
    expect(d.body.products[0]).toMatchObject({ soldToday: 3, totalSold: 3 })
  })

  it('başka bir şirket adına alım: yönetici şirket kasasından öder; satıcı şirket kendi ürününü alamaz', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const seller = await found(a)
    const buyer = await found(b, 3000)
    const pid = await product(a, seller.id, 500)
    const r = await b.client.post(`/companies/products/${pid}/buy`, { quantity: 1, asCompanyId: buyer.id, idempotencyKey: key() }, tok(b))
    expect(r.status).toBe(201)
    expect(r.body.buyer).toMatchObject({ type: 'COMPANY', id: buyer.id })
    expect(await cbalance(buyer.id)).toBe(3000n - 505n)
    expect(await cbalance(seller.id)).toBe(2500n)
    expect((await a.client.post(`/companies/products/${pid}/buy`, { quantity: 1, asCompanyId: seller.id, idempotencyKey: key() }, tok(a))).status).toBe(400)
    expect((await a.client.post(`/companies/products/${pid}/buy`, { quantity: 1, asCompanyId: buyer.id, idempotencyKey: key() }, tok(a))).status).toBe(403)
  })

  it('şirket işvereni: ilan, işe alım, kapasite artışı; maaş şirket kasasından ödenir; genel müdür kendi şirketinde çalışamaz', async () => {
    const a = await registerCitizen(app)
    const e = await registerCitizen(app)
    const c = await found(a, 5000)
    const contractId = await hire(a, c.id, e, 300)
    const me = await e.client.get('/careers/me', tok(e))
    expect(me.body.contract.employer).toMatchObject({ type: 'COMPANY', id: c.id, name: c.name })
    const d = await a.client.get(`/companies/${c.id}`, tok(a))
    expect(d.body).toMatchObject({ employees: 1, capacity: { daily: 13, contracts: 2 } })
    const dash = await a.client.get('/careers/employer', tok(a))
    expect(dash.body.employers.some((x: { type: string; id: string }) => x.type === 'COMPANY' && x.id === c.id)).toBe(true)
    const ct = await prisma.employmentContract.findUniqueOrThrow({ where: { id: contractId } })
    await prisma.employmentContract.update({ where: { id: contractId }, data: { startedAt: new Date(ct.startedAt.getTime() - DAY - 60_000), periodStart: new Date(ct.periodStart.getTime() - DAY - 60_000), nextPayAt: new Date(ct.nextPayAt.getTime() - DAY - 60_000) } })
    await payroll.runDue()
    expect(await cbalance(c.id)).toBe(4700n)
    expect(await balance(e)).toBe(BigInt(STARTING_GRANT + 285)) // %5 gelir vergisi
    const l = await a.client.post('/careers/listings', { employerType: 'COMPANY', companyId: c.id, occupation: 'BUSINESSPERSON', title: 'Müdür', dailySalary: 500, openings: 1 }, tok(a))
    expect((await a.client.post(`/careers/listings/${l.body.id}/apply`, { message: '' }, tok(a))).status).toBe(400)
    const o = await registerCitizen(app)
    expect((await o.client.post('/careers/listings', { employerType: 'COMPANY', companyId: c.id, occupation: 'BUSINESSPERSON', title: 'Sahte', dailySalary: 50, openings: 1 }, tok(o))).status).toBe(403)
  })
})

describe('Hisse piyasası ve devir', () => {
  it('kısmi alım: alıcı bedel + vergi öder, satıcı bedeli alır, hisseler el değiştirir; satıştaki hisse devredilemez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const c = await found(a)
    const oid = await sell(a, c.id, 300, 10)
    const t0 = await treasury()
    const buy = await b.client.post(`/market/orders/${oid}/buy`, { shares: 100, idempotencyKey: key() }, tok(b))
    expect(buy.status).toBe(201)
    expect(buy.body).toMatchObject({ myShares: 100, company: { lastPrice: '10', marketCap: '10000' } })
    expect(buy.body.orders[0]).toMatchObject({ id: oid, shares: 200 })
    expect(await balance(b)).toBe(BigInt(STARTING_GRANT - 1010))
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - COMPANY_FOUNDING_FEE - 2000 + 1000))
    expect((await treasury()) - t0).toBe(10n)
    expect([await sharesOf(c.id, a), await sharesOf(c.id, b)]).toEqual([900, 100])
    const tr = await a.client.post(`/companies/${c.id}/shares/transfer`, { to: b.profile.username, shares: 701 }, tok(a))
    expect(tr.status).toBe(422)
    expect(tr.body.error.code).toBe('INSUFFICIENT_SHARES')
    expect((await b.client.post(`/market/orders/${oid}/buy`, { shares: 201, idempotencyKey: key() }, tok(b))).status).toBe(409)
    expect((await a.client.post(`/market/orders/${oid}/buy`, { shares: 1, idempotencyKey: key() }, tok(a))).status).toBe(400)
    const list = await b.client.get('/market', tok(b))
    expect(list.body.find((r: { company: { id: string } }) => r.company.id === c.id)).toMatchObject({ bestAsk: '10', sharesForSale: 200, volume24h: 100 })
    await a.client.del(`/market/orders/${oid}`, tok(a))
    expect((await a.client.post(`/companies/${c.id}/shares/transfer`, { to: b.profile.username, shares: 100 }, tok(a))).status).toBe(201)
    expect(await sharesOf(c.id, b)).toBe(200)
  })

  it('aynı emre eşzamanlı alımlar emirdeki hisseyi aşamaz; kontrol el değiştirince gündeme yazılır', async () => {
    const a = await registerCitizen(app)
    const c = await found(a)
    const oid = await sell(a, c.id, 600, 1)
    const buyers = await Promise.all([1, 2, 3].map(() => registerCitizen(app)))
    const rs = await Promise.all(buyers.map((b) => b.client.post(`/market/orders/${oid}/buy`, { shares: 250, idempotencyKey: key() }, tok(b))))
    expect(rs.filter((r) => r.status === 201)).toHaveLength(2)
    expect(rs.filter((r) => r.status === 409)).toHaveLength(1)
    const total = (await prisma.shareHolding.aggregate({ where: { companyId: c.id }, _sum: { shares: true } }))._sum.shares
    expect(total).toBe(COMPANY_TOTAL_SHARES)
    const big = await registerCitizen(app)
    await fund(big, 1000n)
    const o2 = await prisma.shareOrder.findUniqueOrThrow({ where: { id: oid } })
    await big.client.post(`/market/orders/${oid}/buy`, { shares: o2.shares, idempotencyKey: key() }, tok(big))
    const winner = buyers[rs.findIndex((r) => r.status === 201)]!
    await winner.client.post(`/companies/${c.id}/shares/transfer`, { to: big.profile.username, shares: 250 }, tok(winner))
    expect(await sharesOf(c.id, big)).toBe(350)
    const sec = buyers[rs.findLastIndex((r) => r.status === 201)]!
    await sec.client.post(`/companies/${c.id}/shares/transfer`, { to: big.profile.username, shares: 250 }, tok(sec))
    expect(await sharesOf(c.id, big)).toBe(600)
    const ag = await big.client.get('/world/agenda', tok(big))
    expect(ag.body.some((e: { title: string }) => e.title === `${c.name} şirketinin kontrolü ${big.profile.username} geçti`)).toBe(true)
  })

  it('hisse toplamı veritabanında korunur: toplamı bozan doğrudan değişiklik işlem sonunda reddedilir', async () => {
    const a = await registerCitizen(app)
    const c = await found(a)
    await expect(prisma.shareHolding.update({ where: { companyId_holderId: { companyId: c.id, holderId: a.profile.id } }, data: { shares: 999 } })).rejects.toThrow()
    expect(await sharesOf(c.id, a)).toBe(1000)
  })
})

describe('Ortaklar kurulu', () => {
  it('kâr payı: azınlık önerir, çoğunluk onaylayınca hisse oranında dağıtılır (%5 gelir vergisi)', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const c = await found(a, 5000)
    await a.client.post(`/companies/${c.id}/shares/transfer`, { to: b.profile.username, shares: 400 }, tok(a))
    const outsider = await registerCitizen(app)
    expect((await outsider.client.post(`/companies/${c.id}/proposals`, { kind: 'DISSOLVE' }, tok(outsider))).status).toBe(403)
    const p = await b.client.post(`/companies/${c.id}/proposals`, { kind: 'DIVIDEND', amount: 1000, note: 'Yıl sonu' }, tok(b))
    expect(p.status).toBe(201)
    expect(p.body[0]).toMatchObject({ kind: 'DIVIDEND', status: 'OPEN', yesShares: 400, noShares: 0, myVote: true })
    expect((await b.client.post(`/companies/${c.id}/proposals`, { kind: 'DIVIDEND', amount: 5 }, tok(b))).body.error.code).toBe('PROPOSAL_EXISTS')
    const [ba, bb, t0] = [await balance(a), await balance(b), await treasury()]
    const v = await a.client.post(`/companies/proposals/${p.body[0].id}/vote`, { approve: true }, tok(a))
    expect(v.body[0]).toMatchObject({ status: 'PASSED', yesShares: 1000 })
    expect((await balance(a)) - ba).toBe(570n)
    expect((await balance(b)) - bb).toBe(380n)
    expect((await treasury()) - t0).toBe(50n)
    expect(await cbalance(c.id)).toBe(4000n)
  })

  it('genel müdür atama çoğunluk hissedarının önerisiyle hemen uygulanır; hayır oyu yarıya ulaşırsa öneri reddedilir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const n = await registerCitizen(app)
    const c = await found(a)
    await a.client.post(`/companies/${c.id}/shares/transfer`, { to: b.profile.username, shares: 600 }, tok(a))
    const p = await b.client.post(`/companies/${c.id}/proposals`, { kind: 'APPOINT_CEO', ceoUsername: n.profile.username }, tok(b))
    expect(p.body[0]).toMatchObject({ status: 'PASSED', target: { id: n.profile.id } })
    const d = await n.client.get(`/companies/${c.id}`, tok(n))
    expect(d.body).toMatchObject({ ceo: { id: n.profile.id }, viewer: { role: 'CEO', canManage: true } })
    expect((await a.client.get(`/companies/${c.id}`, tok(a))).body.viewer.role).toBeNull()
    const q = await a.client.post(`/companies/${c.id}/proposals`, { kind: 'DISSOLVE' }, tok(a))
    expect(q.body[0].status).toBe('OPEN')
    const r = await b.client.post(`/companies/proposals/${q.body[0].id}/vote`, { approve: false }, tok(b))
    expect(r.body[0].status).toBe('REJECTED')
  })

  it('tasfiye: iş ve ticari sözleşmeler biter, çalışan alacağı önce ödenir, kalan kasa ortaklara dağıtılır; ad yeniden kullanılabilir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const e = await registerCitizen(app)
    const other = await registerCitizen(app)
    const c = await found(a, 4000)
    await a.client.post(`/companies/${c.id}/shares/transfer`, { to: b.profile.username, shares: 250 }, tok(a))
    const contractId = await hire(a, c.id, e, 400)
    const oc = await found(other, 2000)
    const tc = await other.client.post('/contracts', { asCompanyId: oc.id, counterpartyType: 'COMPANY', counterparty: c.name, proposerRole: 'PAYEE', category: 'SERVICE', title: 'Danışmanlık', amountPerInstallment: 100, installments: 5 }, tok(other))
    expect(tc.status).toBe(201)
    const oid = await sell(b, c.id, 50, 5)
    const [ba, bb] = [await balance(a), await balance(b)]
    const p = await a.client.post(`/companies/${c.id}/proposals`, { kind: 'DISSOLVE' }, tok(a))
    expect(p.body[0].status).toBe('PASSED')
    const co = await prisma.company.findUniqueOrThrow({ where: { id: c.id } })
    expect(co).toMatchObject({ status: 'DISSOLVED', totalShares: 0 })
    expect(await prisma.shareHolding.count({ where: { companyId: c.id } })).toBe(0)
    expect((await prisma.employmentContract.findUniqueOrThrow({ where: { id: contractId } })).endReason).toBe('EMPLOYER_DISSOLVED')
    expect((await prisma.tradeContract.findUniqueOrThrow({ where: { id: tc.body.id } })).status).toBe('DISSOLVED')
    expect((await prisma.shareOrder.findUniqueOrThrow({ where: { id: oid } })).status).toBe('CANCELLED')
    expect(await cbalance(c.id)).toBe(0n)
    const paidToOwners = (await balance(a)) - ba + ((await balance(b)) - bb)
    const empGot = (await balance(e)) - BigInt(STARTING_GRANT)
    expect(paidToOwners + empGot).toBeGreaterThan(3900n) // kasa (4000) − maaş vergisi
    expect((await balance(b)) - bb).toBe(paidToOwners / 4n) // %25 hisse, aşağı yuvarlanır
    expect((await a.client.get(`/companies/${c.id}`, tok(a))).body).toMatchObject({ status: 'DISSOLVED', treasury: null })
    const again = await other.client.post('/companies', { name: c.name, sector: 'MEDIA', capital: 1000, idempotencyKey: key() }, tok(other))
    expect(again.status).toBe(201)
    const health = await ledger.health()
    expect(health.ok).toBe(true)
  })
})

describe('Ticari sözleşmeler', () => {
  it('teklif → kabul (ilk taksit) → otomatik taksitler → tamamlanma; her iki taraf itibar kazanır', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const payer = await found(a, 3000)
    const payee = await found(b, 1000)
    const r = await a.client.post('/contracts', { asCompanyId: payer.id, counterpartyType: 'COMPANY', counterparty: payee.name, proposerRole: 'PAYER', category: 'SUPPLY', title: 'Kereste tedariki', terms: 'Her gün 1 ton', amountPerInstallment: 500, installments: 3 }, tok(a))
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ status: 'PROPOSED', myRole: 'PAYER', canAccept: false, canCancel: true, payer: { id: payer.id }, payee: { id: payee.id } })
    expect((await a.client.post(`/contracts/${r.body.id}/accept`, {}, tok(a))).status).toBe(403)
    const inbox = await b.client.get('/contracts/mine', tok(b))
    expect(inbox.body[0]).toMatchObject({ id: r.body.id, myRole: 'PAYEE', canAccept: true })
    const acc2 = await b.client.post(`/contracts/${r.body.id}/accept`, {}, tok(b))
    expect(acc2.body).toMatchObject({ status: 'ACTIVE', installmentsPaid: 1, totalPaid: '500' })
    expect(await cbalance(payer.id)).toBe(3000n - 505n)
    expect(await cbalance(payee.id)).toBe(1500n)
    await rewindTrade(r.body.id, DAY + 60_000)
    await trade.runDue()
    await rewindTrade(r.body.id, DAY + 60_000)
    await trade.runDue()
    const done = await b.client.get(`/contracts/${r.body.id}`, tok(b))
    expect(done.body).toMatchObject({ status: 'COMPLETED', installmentsPaid: 3, totalPaid: '1500' })
    expect(done.body.events.map((e: { kind: string }) => e.kind)).toContain('COMPLETED')
    expect(await cbalance(payee.id)).toBe(2500n)
    const reps = await prisma.company.findMany({ where: { id: { in: [payer.id, payee.id] } }, select: { reputation: true } })
    expect(reps.map((x) => x.reputation)).toEqual([50 + COMPLETION_REPUTATION_BONUS, 50 + COMPLETION_REPUTATION_BONUS])
  })

  it('çalışansız şirket aynı anda tek sözleşmede alacaklı olabilir; ilk taksiti ödeyemeyen teklif kabul edilemez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const payee = await found(b, 1000)
    const mk = (amount = 100) => a.client.post('/contracts', { counterpartyType: 'COMPANY', counterparty: payee.name, proposerRole: 'PAYER', category: 'SERVICE', title: 'Bakım', amountPerInstallment: amount, installments: 2 }, tok(a))
    const r1 = await mk()
    const r2 = await mk()
    const r3 = await mk(1_000_000)
    expect((await b.client.post(`/contracts/${r1.body.id}/accept`, {}, tok(b))).status).toBe(201)
    const second = await b.client.post(`/contracts/${r2.body.id}/accept`, {}, tok(b))
    expect(second.status).toBe(409)
    expect(second.body.error.code).toBe('CONTRACT_CAPACITY')
    await b.client.post(`/contracts/${r1.body.id}/release`, {}, tok(b))
    const poor = await b.client.post(`/contracts/${r3.body.id}/accept`, {}, tok(b))
    expect(poor.status).toBe(422)
    const dec = await b.client.post(`/contracts/${r2.body.id}/decline`, {}, tok(b))
    expect(dec.body.status).toBe('DECLINED')
    expect((await a.client.post(`/contracts/${r3.body.id}/decline`, {}, tok(a))).status).toBe(403)
    expect((await a.client.post(`/contracts/${r3.body.id}/cancel`, {}, tok(a))).body.status).toBe('CANCELLED')
    const rel = await prisma.tradeContract.findUniqueOrThrow({ where: { id: r1.body.id } })
    expect(rel.status).toBe('RELEASED')
  })

  it('art arda iki taksit ödenmezse sözleşme ihlal edilir: ödeyenin itibarı düşer, gündeme yazılır', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const payer = await found(a, 1000)
    const payee = await found(b, 1000)
    const r = await b.client.post('/contracts', { asCompanyId: payee.id, counterpartyType: 'COMPANY', counterparty: payer.name, proposerRole: 'PAYEE', category: 'PARTNERSHIP', title: 'Ortak pazar', amountPerInstallment: 300, installments: 5 }, tok(b))
    await a.client.post(`/contracts/${r.body.id}/accept`, {}, tok(a))
    await drainCompany(payer.id)
    await rewindTrade(r.body.id, DAY + 60_000)
    await trade.runDue()
    const m = await prisma.tradeContract.findUniqueOrThrow({ where: { id: r.body.id } })
    expect(m).toMatchObject({ status: 'ACTIVE', missedPayments: 1, installmentsPaid: 1 })
    await rewindTrade(r.body.id, DAY + 60_000)
    await trade.runDue()
    const br = await prisma.tradeContract.findUniqueOrThrow({ where: { id: r.body.id } })
    expect(br.status).toBe('BREACHED')
    expect((await prisma.company.findUniqueOrThrow({ where: { id: payer.id } })).reputation).toBe(50 - BREACH_REPUTATION_PENALTY)
    const ag = await a.client.get('/world/agenda', tok(a))
    expect(ag.body.some((e: { title: string }) => e.title === `${payer.name} sözleşmeyi ihlal etti`)).toBe(true)
  })

  it('sözleşme yalnız taraflarca görülür; kendiyle sözleşme yapılamaz', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const x = await registerCitizen(app)
    const r = await a.client.post('/contracts', { counterpartyType: 'PLAYER', counterparty: b.profile.username, proposerRole: 'PAYEE', category: 'OTHER', title: 'Çeviri', amountPerInstallment: 50, installments: 1 }, tok(a))
    expect((await x.client.get(`/contracts/${r.body.id}`, tok(x))).status).toBe(404)
    const ok = await b.client.post(`/contracts/${r.body.id}/accept`, {}, tok(b))
    expect(ok.body).toMatchObject({ status: 'COMPLETED', totalPaid: '50' })
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT + 50))
    expect((await a.client.post('/contracts', { counterpartyType: 'PLAYER', counterparty: a.profile.username, proposerRole: 'PAYER', category: 'OTHER', title: 'Kendime', amountPerInstallment: 5, installments: 1 }, tok(a))).status).toBe(400)
  })
})
