// Bankacılık: transfer (vergili), iade, birikim hesabı, oyuncular arası kredi, temerrüt, borçlar, ekonomi göstergeleri.
// Gerçek API + PostgreSQL + Redis. Zaman, kredi tarihleri geri alınarak simüle edilir.
import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { DAILY_TRANSFER_LIMIT, LOAN_DEFAULT_REPUTATION_PENALTY, LOAN_REPAID_REPUTATION_BONUS, MAX_ACTIVE_LOANS_AS_BORROWER, STARTING_GRANT } from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'
import { LoansService } from '../src/bank/loans.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let loans: LoansService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
  loans = app.get(LoansService)
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const key = () => randomUUID()
const DAY = 86_400_000

const acc = (c: Citizen, kind: 'MAIN' | 'SAVINGS' = 'MAIN') => prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind } } })
const balance = async (c: Citizen, kind: 'MAIN' | 'SAVINGS' = 'MAIN') => (await acc(c, kind)).balance
const treasury = async () => (await prisma.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' } })).balance

/** Test kurulumu: Hazine'den gerçek defter kaydıyla para (yüksek tutarlı senaryolar için). */
async function fund(c: Citizen, amount: bigint) {
  const mint = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
  const a = await acc(c)
  await prisma.$transaction((tx) => ledger.post(tx, { type: 'ADMIN_ADJUSTMENT', idempotencyKey: `test-fund:${randomUUID()}`, description: 'test', lines: [{ accountId: mint.id, amount: -amount }, { accountId: a.id, amount }] }))
}
/** Test kurulumu: oyuncunun parasını başka bir vatandaşa aktarır (yalnızca `keep` kalır). */
async function drain(c: Citizen, keep = 0n) {
  const sink = await registerCitizen(app)
  const [a, b] = [await acc(c), await acc(sink)]
  const amount = a.balance - keep
  if (amount > 0n) await prisma.$transaction((tx) => ledger.post(tx, { type: 'TRANSFER', idempotencyKey: `test-drain:${randomUUID()}`, description: 'test', lines: [{ accountId: a.id, amount: -amount }, { accountId: b.id, amount }] }))
}
async function send(from: Citizen, to: string, amount: number, k = key()) {
  return from.client.post('/bank/transfers', { to, amount, description: 'Kira', idempotencyKey: k }, tok(from))
}
/** Kredinin vadesini geriye alır. */
async function rewindLoan(id: string, ms: number) {
  const l = await prisma.loan.findUniqueOrThrow({ where: { id } })
  await prisma.loan.update({ where: { id }, data: { nextDueAt: new Date(l.nextDueAt.getTime() - ms), startedAt: new Date(l.startedAt.getTime() - ms) } })
}
async function lend(lender: Citizen, borrower: Citizen, principal = 1000, rateBps = 1000, termDays = 2) {
  const o = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal, rateBps, termDays, note: 'Hayırlı olsun' }, tok(lender))
  if (o.status !== 201) throw new Error(`teklif başarısız: ${o.status} ${JSON.stringify(o.body)}`)
  const a = await borrower.client.post(`/loans/offers/${o.body.id}/accept`, {}, tok(borrower))
  if (a.status !== 201) throw new Error(`kabul başarısız: ${a.status} ${JSON.stringify(a.body)}`)
  return a.body.id as string
}

describe('Hesaplar ve transfer', () => {
  it('banka özeti: ana hesap, vergi politikası, günlük transfer hakkı', async () => {
    const a = await registerCitizen(app)
    const r = await a.client.get('/bank/overview', tok(a))
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ main: { balance: String(STARTING_GRANT) }, savings: null, tax: { transferTaxBps: 100, incomeTaxBps: 500 }, dailyTransferLeft: String(DAILY_TRANSFER_LIMIT) })
  })

  it('alıcı adı veya hesap numarasıyla bulunur; bilinmeyen alıcı 404', async () => {
    const b = await registerCitizen(app)
    const a = await registerCitizen(app)
    const byName = await a.client.get(`/bank/recipient?to=${b.profile.username.toLowerCase()}`, tok(a))
    expect(byName.body).toMatchObject({ username: b.profile.username, accountNumber: (await acc(b)).number })
    const byNo = await a.client.get(`/bank/recipient?to=${(await acc(b)).number.toLowerCase()}`, tok(a))
    expect(byNo.body.username).toBe(b.profile.username)
    expect((await a.client.get('/bank/recipient?to=YokBoyleBiri', tok(a))).status).toBe(404)
  })

  it('transfer: alıcı tutarın tamamını alır, gönderen %1 vergiyi üstüne öder, vergi Devlet Hazinesi\'ne gider', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const t0 = await treasury()
    const r = await send(a, b.profile.username, 1000)
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ amount: '1000', tax: '10', total: '1010', to: { username: b.profile.username }, balance: String(STARTING_GRANT - 1010) })
    expect(await balance(b)).toBe(BigInt(STARTING_GRANT + 1000))
    expect((await treasury()) - t0).toBe(10n)
    const st = await a.client.get('/bank/statement/main?types=TRANSFER', tok(a))
    expect(st.body[0]).toMatchObject({ type: 'TRANSFER', amount: '-1010', counterparty: b.profile.username })
    const stB = await b.client.get('/economy/transactions', tok(b))
    expect(stB.body[0]).toMatchObject({ type: 'TRANSFER', amount: '1000', counterparty: a.profile.username })
    const notes = await b.client.get('/notifications', tok(b))
    expect(notes.body.items[0]).toMatchObject({ kind: 'bank.transfer_in' })
    const home = await a.client.get('/home', tok(a))
    expect(home.body.tasks.find((t: { id: string }) => t.id === 'transfer')).toMatchObject({ done: true, lockedUntilPhase: null })
    expect((await ledger.health()).ok).toBe(true)
  })

  it('aynı işlem anahtarıyla tekrar gönderim ikinci kez para çekmez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const k = key()
    const [r1, r2] = await Promise.all([send(a, b.profile.username, 500, k), send(a, b.profile.username, 500, k)])
    expect([r1.status, r2.status]).toEqual([201, 201])
    expect(r1.body.transactionId).toBe(r2.body.transactionId)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - 505))
  })

  it('kendine transfer, yetersiz bakiye ve geçersiz tutar reddedilir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    expect((await send(a, a.profile.username, 10)).status).toBe(400)
    const poor = await send(a, b.profile.username, STARTING_GRANT)
    expect(poor.status).toBe(422)
    expect(poor.body.error.code).toBe('INSUFFICIENT_FUNDS')
    expect((await send(a, b.profile.username, -5)).status).toBe(400)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT))
  })

  it('eşzamanlı transferler bakiyeyi eksiye düşüremez', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const res = await Promise.all(Array.from({ length: 5 }, () => send(a, b.profile.username, 3000)))
    expect(res.filter((r) => r.status === 201).length).toBe(3)
    expect(res.filter((r) => r.status === 422).length).toBe(2)
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - 3 * 3030))
    expect((await ledger.health()).ok).toBe(true)
  })

  it(`günlük transfer sınırı (${DAILY_TRANSFER_LIMIT}, vergi dahil) aşılamaz`, async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    await fund(a, 200_000n)
    expect((await send(a, b.profile.username, 99_000)).status).toBe(201) // 99.990 ak
    const over = await send(a, b.profile.username, 100)
    expect(over.status).toBe(422)
    expect(over.body.error.code).toBe('DAILY_LIMIT')
    expect((await a.client.get('/bank/overview', tok(a))).body.dailyTransferLeft).toBe('10')
  })

  it('iade: alıcı gelen transferi geri gönderir (vergi iade edilmez); ikinci iade ve gönderenin iadesi reddedilir', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const r = await send(a, b.profile.username, 2000)
    const txId = r.body.transactionId
    const detailA = await a.client.get(`/bank/transactions/${txId}`, tok(a))
    expect(detailA.body).toMatchObject({ myAmount: '-2020', canRefund: false })
    expect(detailA.body.lines.map((l: { owner: string }) => l.owner).sort()).toEqual([a.profile.username, b.profile.username, 'Devlet Hazinesi'].sort())
    expect((await a.client.post(`/bank/transactions/${txId}/refund`, {}, tok(a))).status).toBe(403)
    const detailB = await b.client.get(`/bank/transactions/${txId}`, tok(b))
    expect(detailB.body).toMatchObject({ myAmount: '2000', canRefund: true })
    const ref = await b.client.post(`/bank/transactions/${txId}/refund`, { reason: 'Yanlış kişi' }, tok(b))
    expect(ref.status).toBe(201)
    expect(ref.body).toMatchObject({ canRefund: false })
    expect(ref.body.reversedBy).toBeTruthy()
    expect(await balance(a)).toBe(BigInt(STARTING_GRANT - 20))
    expect(await balance(b)).toBe(BigInt(STARTING_GRANT))
    expect((await b.client.post(`/bank/transactions/${txId}/refund`, {}, tok(b))).status).toBe(409)
    const outsider = await registerCitizen(app)
    expect((await outsider.client.get(`/bank/transactions/${txId}`, tok(outsider))).status).toBe(404)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('birikim hesabı: açılır, para yatırılır ve çekilir; fazlası çekilemez', async () => {
    const a = await registerCitizen(app)
    expect((await a.client.post('/bank/savings/deposit', { amount: 10, idempotencyKey: key() }, tok(a))).status).toBe(404)
    const open = await a.client.post('/bank/savings', {}, tok(a))
    expect(open.status).toBe(201)
    expect(open.body.savings).toMatchObject({ balance: '0' })
    expect((await a.client.post('/bank/savings', {}, tok(a))).status).toBe(409)
    const dep = await a.client.post('/bank/savings/deposit', { amount: 3000, idempotencyKey: key() }, tok(a))
    expect(dep.body).toMatchObject({ main: { balance: '7000' }, savings: { balance: '3000' } })
    const wd = await a.client.post('/bank/savings/withdraw', { amount: 1000, idempotencyKey: key() }, tok(a))
    expect(wd.body).toMatchObject({ main: { balance: '8000' }, savings: { balance: '2000' } })
    const over = await a.client.post('/bank/savings/withdraw', { amount: 5000, idempotencyKey: key() }, tok(a))
    expect(over.status).toBe(422)
    const st = await a.client.get('/bank/statement/savings', tok(a))
    expect(st.body.map((l: { type: string }) => l.type)).toEqual(['SAVINGS_WITHDRAWAL', 'SAVINGS_DEPOSIT'])
  })
})

describe('Krediler', () => {
  it('talep → teklif → kabul: anapara aktarılır, talep karşılanır; taksitler otomatik tahsil edilir; erken ödemeyle kapanır', async () => {
    const borrower = await registerCitizen(app)
    const lender = await registerCitizen(app)
    const req = await borrower.client.post('/loans/requests', { amount: 2000, maxRateBps: 1000, termDays: 4, purpose: 'Dükkân kirası' }, tok(borrower))
    expect(req.status).toBe(201)
    expect((await borrower.client.post('/loans/requests', { amount: 500, maxRateBps: 0, termDays: 1, purpose: 'İkinci' }, tok(borrower))).status).toBe(409)
    const list = await lender.client.get('/loans/requests', tok(lender))
    expect(list.body.find((r: { id: string }) => r.id === req.body.id)).toMatchObject({ amount: '2000', borrower: { username: borrower.profile.username, activeLoans: 0, defaults: 0 } })
    expect((await borrower.client.post('/loans/offers', { requestId: req.body.id, principal: 2000, rateBps: 500, termDays: 4 }, tok(borrower))).status).toBe(400)

    const offer = await lender.client.post('/loans/offers', { requestId: req.body.id, principal: 2000, rateBps: 1000, termDays: 4, note: 'Uygun faiz' }, tok(lender))
    expect(offer.status).toBe(201)
    expect(offer.body).toMatchObject({ totalDue: '2200', installment: '550', status: 'PENDING' })
    const mine = await borrower.client.get('/loans/mine', tok(borrower))
    expect(mine.body.incomingOffers[0].id).toBe(offer.body.id)
    expect(mine.body.myRequest).toMatchObject({ id: req.body.id, offers: 1 })

    const accepted = await borrower.client.post(`/loans/offers/${offer.body.id}/accept`, {}, tok(borrower))
    expect(accepted.status).toBe(201)
    expect(accepted.body).toMatchObject({ principal: '2000', totalDue: '2200', remaining: '2200', status: 'ACTIVE', role: 'BORROWER' })
    expect(accepted.body.events[0].kind).toBe('DISBURSED')
    const loanId = accepted.body.id
    expect(await balance(borrower)).toBe(BigInt(STARTING_GRANT + 2000))
    expect(await balance(lender)).toBe(BigInt(STARTING_GRANT - 2000))
    expect((await prisma.loanRequest.findUniqueOrThrow({ where: { id: req.body.id } })).status).toBe('FUNDED')
    expect((await borrower.client.post(`/loans/offers/${offer.body.id}/accept`, {}, tok(borrower))).status).toBe(409)

    await rewindLoan(loanId, DAY + 60_000)
    await Promise.all([loans.runDue(), loans.runDue()])
    let l = await lender.client.get(`/loans/${loanId}`, tok(lender))
    expect(l.body).toMatchObject({ repaid: '550', remaining: '1650', overdue: '0', installmentsDue: 1, role: 'LENDER' })
    expect(await balance(lender)).toBe(BigInt(STARTING_GRANT - 2000 + 550))

    const r0 = (await prisma.playerProfile.findUniqueOrThrow({ where: { id: borrower.profile.id } })).reputation
    expect((await borrower.client.post(`/loans/${loanId}/repay`, { amount: 5000, idempotencyKey: key() }, tok(borrower))).status).toBe(400)
    const pre = await borrower.client.post(`/loans/${loanId}/repay`, { amount: 1650, idempotencyKey: key() }, tok(borrower))
    expect(pre.status).toBe(201)
    expect(pre.body).toMatchObject({ status: 'REPAID', remaining: '0' })
    expect(await balance(lender)).toBe(BigInt(STARTING_GRANT + 200))
    expect((await prisma.playerProfile.findUniqueOrThrow({ where: { id: borrower.profile.id } })).reputation).toBe(r0 + LOAN_REPAID_REPUTATION_BONUS)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('taksit ana hesap yetmezse birikimden alınır; para yoksa gecikme, 3 gecikmede temerrüt, itibar düşer, gündeme yazılır; para gelince tahsil sürer', async () => {
    const borrower = await registerCitizen(app)
    const lender = await registerCitizen(app)
    const loanId = await lend(lender, borrower, 1000, 0, 2) // 2 x 500
    await borrower.client.post('/bank/savings', {}, tok(borrower))
    await borrower.client.post('/bank/savings/deposit', { amount: 300, idempotencyKey: key() }, tok(borrower))
    await drain(borrower, 0n)

    await rewindLoan(loanId, DAY + 60_000)
    await loans.runDue()
    let l = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } })
    expect(l).toMatchObject({ repaid: 300n, missedPayments: 1, status: 'ACTIVE' })
    expect(await balance(borrower, 'SAVINGS')).toBe(0n)

    const rep0 = (await prisma.playerProfile.findUniqueOrThrow({ where: { id: borrower.profile.id } })).reputation
    await rewindLoan(loanId, 2 * DAY)
    await loans.runDue()
    l = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } })
    expect(l).toMatchObject({ status: 'DEFAULTED', missedPayments: 3, repaid: 300n })
    expect((await prisma.playerProfile.findUniqueOrThrow({ where: { id: borrower.profile.id } })).reputation).toBe(rep0 - LOAN_DEFAULT_REPUTATION_PENALTY)
    const agenda = await lender.client.get('/world/agenda', tok(lender))
    expect(agenda.body.some((e: { kind: string; title: string }) => e.kind === 'loan.defaulted' && e.title.includes(borrower.profile.username))).toBe(true)
    const debts = await borrower.client.get('/bank/debts', tok(borrower))
    expect(debts.body.loansOwed[0]).toMatchObject({ loanId, remaining: '700', overdue: '700', status: 'DEFAULTED' })
    expect(debts.body.totalDebt).toBe('700')
    expect((await lender.client.get('/bank/debts', tok(lender))).body.loansReceivable[0]).toMatchObject({ remaining: '700' })

    await fund(borrower, 1000n)
    await rewindLoan(loanId, DAY)
    await loans.runDue()
    l = await prisma.loan.findUniqueOrThrow({ where: { id: loanId } })
    expect(l).toMatchObject({ status: 'REPAID', repaid: 1000n })
    expect(await balance(borrower)).toBe(300n)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('alacaklı borcu silebilir; borçlu kendi borcunu silemez', async () => {
    const borrower = await registerCitizen(app)
    const lender = await registerCitizen(app)
    const loanId = await lend(lender, borrower)
    expect((await borrower.client.post(`/loans/${loanId}/forgive`, {}, tok(borrower))).status).toBe(404)
    const f = await lender.client.post(`/loans/${loanId}/forgive`, {}, tok(lender))
    expect(f.body).toMatchObject({ status: 'FORGIVEN' })
    await rewindLoan(loanId, DAY + 60_000)
    expect(await loans.runDue()).toBe(0)
  })

  it('kabul anında alacaklının parası yoksa kredi açılmaz; kendine kredi yok; açık kredi sınırı', async () => {
    const borrower = await registerCitizen(app)
    const lender = await registerCitizen(app)
    expect((await lender.client.post('/loans/offers', { borrower: lender.profile.username, principal: 500, rateBps: 0, termDays: 1 }, tok(lender))).status).toBe(400)
    const o = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 9000, rateBps: 0, termDays: 1 }, tok(lender))
    await drain(lender, 100n)
    const r = await borrower.client.post(`/loans/offers/${o.body.id}/accept`, {}, tok(borrower))
    expect(r.status).toBe(422)
    expect(r.body.error.code).toBe('LENDER_INSUFFICIENT_FUNDS')
    expect(await balance(borrower)).toBe(BigInt(STARTING_GRANT))

    for (let i = 0; i < MAX_ACTIVE_LOANS_AS_BORROWER; i++) await lend(await registerCitizen(app), borrower, 100, 0, 5)
    const extra = await registerCitizen(app)
    const o2 = await extra.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 100, rateBps: 0, termDays: 1 }, tok(extra))
    const tooMany = await borrower.client.post(`/loans/offers/${o2.body.id}/accept`, {}, tok(borrower))
    expect(tooMany.status).toBe(409)
    expect(tooMany.body.error.code).toBe('TOO_MANY_LOANS')
  })

  it('aynı teklifin eşzamanlı iki kabulü tek kredi açar', async () => {
    const borrower = await registerCitizen(app)
    const lender = await registerCitizen(app)
    const o = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 1000, rateBps: 100, termDays: 3 }, tok(lender))
    const res = await Promise.all([1, 2].map(() => borrower.client.post(`/loans/offers/${o.body.id}/accept`, {}, tok(borrower))))
    expect(res.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await prisma.loan.count({ where: { offerId: o.body.id } })).toBe(1)
    expect(await balance(lender)).toBe(BigInt(STARTING_GRANT - 1000))
  })

  it('teklif reddi ve geri çekme', async () => {
    const borrower = await registerCitizen(app)
    const lender = await registerCitizen(app)
    const o1 = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 500, rateBps: 0, termDays: 1 }, tok(lender))
    expect((await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 600, rateBps: 0, termDays: 1 }, tok(lender))).status).toBe(409)
    expect((await borrower.client.post(`/loans/offers/${o1.body.id}/decline`, {}, tok(borrower))).status).toBe(204)
    const o2 = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 600, rateBps: 0, termDays: 1 }, tok(lender))
    expect((await lender.client.del(`/loans/offers/${o2.body.id}`, tok(lender))).status).toBe(204)
    expect((await borrower.client.post(`/loans/offers/${o2.body.id}/accept`, {}, tok(borrower))).status).toBe(409)
  })
})

describe('Ekonomi göstergeleri', () => {
  it('para arzı Hazine\'den çıkan paraya eşittir; defter dengeli', async () => {
    const a = await registerCitizen(app)
    const r = await a.client.get('/bank/economy', tok(a))
    expect(r.status).toBe(200)
    const mint = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
    expect(BigInt(r.body.moneySupply)).toBe(-mint.balance)
    expect(BigInt(r.body.stateTreasury)).toBe(await treasury())
    expect(r.body.ledgerOk).toBe(true)
    expect(r.body.citizens).toBe(await prisma.playerProfile.count())
    expect(BigInt(r.body.taxCollected24h)).toBeGreaterThan(0n)
  })
})
