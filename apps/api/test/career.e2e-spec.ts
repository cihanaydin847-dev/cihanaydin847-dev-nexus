// Kariyer sistemi: iş ilanları, başvuru → teklif → kabul, maaş bordrosu, terfi, ayrılma, değerlendirme.
// Her test gerçek API + PostgreSQL + Redis üzerinde çalışır. Zaman, sözleşme tarihleri geri alınarak simüle edilir.
import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { MAX_MISSED_PAYMENTS, MAX_PENDING_JOB_APPLICATIONS, STARTING_GRANT } from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'
import { PayrollService } from '../src/careers/payroll.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let payroll: PayrollService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
  payroll = app.get(PayrollService)
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const HOUR = 3_600_000
/** Gelir vergisi sonrası net maaş (varsayılan %5; vergi aşağı yuvarlanır) */
const INCOME_TAX_BPS = 500n
const net = (gross: bigint) => gross - (gross * INCOME_TAX_BPS) / 10_000n
const DAY = 24 * HOUR

async function balance(c: Citizen) {
  return (await prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })).balance
}

async function listing(employer: Citizen, extra: Record<string, unknown> = {}) {
  const res = await employer.client.post(
    '/careers/listings',
    { employerType: 'PLAYER', occupation: 'JOURNALIST', title: 'Muhabir', description: 'Saha haberleri', dailySalary: 500, openings: 1, ...extra },
    tok(employer),
  )
  if (res.status !== 201) throw new Error(`ilan başarısız: ${res.status} ${JSON.stringify(res.body)}`)
  return res.body.id as string
}

/** İlan → başvuru → teklif → kabul. Sözleşme kimliğini döndürür. */
async function hire(employer: Citizen, employee: Citizen, listingId?: string, extra: Record<string, unknown> = {}) {
  const id = listingId ?? (await listing(employer, extra))
  const app1 = await employee.client.post(`/careers/listings/${id}/apply`, { message: 'Deneyimliyim' }, tok(employee))
  if (app1.status !== 201) throw new Error(`başvuru başarısız: ${app1.status} ${JSON.stringify(app1.body)}`)
  const offer = await employer.client.post(`/careers/applications/${app1.body.id}/offer`, { note: 'Hoş geldin' }, tok(employer))
  if (offer.status !== 201) throw new Error(`teklif başarısız: ${offer.status} ${JSON.stringify(offer.body)}`)
  const acc = await employee.client.post(`/careers/applications/${app1.body.id}/accept`, {}, tok(employee))
  if (acc.status !== 201) throw new Error(`kabul başarısız: ${acc.status} ${JSON.stringify(acc.body)}`)
  return acc.body.contract.id as string
}

/** Sözleşmenin dönemini geriye alır: ödeme vadesi geçmiş gibi olur. */
async function rewind(contractId: string, ms: number) {
  const c = await prisma.employmentContract.findUniqueOrThrow({ where: { id: contractId } })
  await prisma.employmentContract.update({
    where: { id: contractId },
    data: { startedAt: new Date(c.startedAt.getTime() - ms), periodStart: new Date(c.periodStart.getTime() - ms), nextPayAt: new Date(c.nextPayAt.getTime() - ms), ...(c.endsAt ? { endsAt: new Date(c.endsAt.getTime() - ms) } : {}) },
  })
}

const mainId = async (c: Citizen) => (await prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })).id

/** Test kurulumu: iki oyuncu hesabı arasında gerçek çift taraflı defter transferi (banka uç noktası Aşama 5'te). */
async function move(from: Citizen, to: Citizen, amount: bigint) {
  const [a, b] = [await mainId(from), await mainId(to)]
  await prisma.$transaction((tx) => ledger.post(tx, { type: 'TRANSFER', idempotencyKey: `test:${randomUUID()}`, description: 'test aktarımı', lines: [{ accountId: a, amount: -amount }, { accountId: b, amount }] }))
}

/** İşvereni fakirleştirir: parasını başka bir vatandaşa aktarır. */
async function drain(c: Citizen, keep: bigint) {
  await move(c, await registerCitizen(app), (await balance(c)) - keep)
}

describe('İş ilanları', () => {
  it('oyuncu kendi adına ilan açar, ilan listede görünür; kendi ilanına başvuramaz', async () => {
    const a = await registerCitizen(app)
    const id = await listing(a, { title: 'Baş Muhabir', dailySalary: 750 })
    const list = await a.client.get('/careers/listings?occupation=JOURNALIST', tok(a))
    const mine = list.body.find((l: { id: string }) => l.id === id)
    expect(mine).toMatchObject({ title: 'Baş Muhabir', dailySalary: '750', canManage: true, pendingApplications: 0, employer: { type: 'PLAYER', name: a.profile.username } })
    const self = await a.client.post(`/careers/listings/${id}/apply`, {}, tok(a))
    expect(self.status).toBe(400)
    expect(self.body.error.code).toBe('OWN_LISTING')
  })

  it('geçersiz maaş ve alanlar reddedilir', async () => {
    const a = await registerCitizen(app)
    const bad = await a.client.post('/careers/listings', { employerType: 'PLAYER', occupation: 'PILOT', title: 'x', dailySalary: 0, openings: 0 }, tok(a))
    expect(bad.status).toBe(400)
    const big = await a.client.post('/careers/listings', { employerType: 'PLAYER', occupation: 'LAWYER', title: 'Avukat', dailySalary: 10_001, openings: 1 }, tok(a))
    expect(big.status).toBe(400)
  })

  it('hanedan adına ilanı yalnızca HIRE yetkili üye açabilir', async () => {
    const head = await registerCitizen(app)
    const member = await registerCitizen(app)
    const outsider = await registerCitizen(app)
    const d = await head.client.post('/dynasties', { name: `Kariyer ${randomUUID().replace(/[^a-f]/g, '').slice(0, 8)}`, emblem: 2 }, tok(head))
    expect(d.status).toBe(201)
    const dynastyId = d.body.dynasty.id
    const inv = await head.client.post(`/dynasties/${dynastyId}/invites`, { username: member.profile.username, role: 'MEMBER' }, tok(head))
    await member.client.post(`/dynasties/invites/${inv.body.id}/accept`, {}, tok(member))
    const body = { employerType: 'DYNASTY', dynastyId, occupation: 'MANAGER', title: 'Kâhya', dailySalary: 300, openings: 1 }
    expect((await member.client.post('/careers/listings', body, tok(member))).status).toBe(403)
    expect((await outsider.client.post('/careers/listings', body, tok(outsider))).status).toBe(403)
    const ok = await head.client.post('/careers/listings', body, tok(head))
    expect(ok.status).toBe(201)
    expect(ok.body.employer).toMatchObject({ type: 'DYNASTY', id: dynastyId })
  })

  it('ilan kapatılınca açık başvurular düşer ve yeni başvuru alınmaz', async () => {
    const a = await registerCitizen(app)
    const b = await registerCitizen(app)
    const c = await registerCitizen(app)
    const id = await listing(a)
    const app1 = await b.client.post(`/careers/listings/${id}/apply`, {}, tok(b))
    expect((await a.client.post(`/careers/listings/${id}/close`, {}, tok(a))).body.status).toBe('CLOSED')
    expect((await prisma.jobApplication.findUniqueOrThrow({ where: { id: app1.body.id } })).status).toBe('EXPIRED')
    expect((await c.client.post(`/careers/listings/${id}/apply`, {}, tok(c))).status).toBe(409)
    expect((await b.client.post(`/careers/listings/${id}/close`, {}, tok(b))).status).toBe(403)
  })
})

describe('Başvuru ve işe alım', () => {
  it('başvuru → teklif → kabul: sözleşme başlar, profil ve ana sayfa güncellenir, dünya gündemine yazılır', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await listing(boss, { occupation: 'LAWYER', title: 'Kıdemli Avukat', dailySalary: 900, durationDays: 30 })
    const ap = await emp.client.post(`/careers/listings/${id}/apply`, { message: 'Hukuk mezunuyum' }, tok(emp))
    expect(ap.status).toBe(201)
    expect(ap.body.status).toBe('PENDING')
    const dup = await emp.client.post(`/careers/listings/${id}/apply`, {}, tok(emp))
    expect(dup.status).toBe(409)
    expect(dup.body.error.code).toBe('ALREADY_APPLIED')

    const apps = await boss.client.get(`/careers/listings/${id}/applications`, tok(boss))
    expect(apps.body[0]).toMatchObject({ id: ap.body.id, message: 'Hukuk mezunuyum', applicant: { username: emp.profile.username } })
    expect((await emp.client.get(`/careers/listings/${id}/applications`, tok(emp))).status).toBe(403)

    // Teklif verilmeden kabul edilemez
    expect((await emp.client.post(`/careers/applications/${ap.body.id}/accept`, {}, tok(emp))).status).toBe(409)
    const offer = await boss.client.post(`/careers/applications/${ap.body.id}/offer`, { note: 'Pazartesi başla' }, tok(boss))
    expect(offer.body).toMatchObject({ status: 'OFFERED', offerNote: 'Pazartesi başla' })
    const acc = await emp.client.post(`/careers/applications/${ap.body.id}/accept`, {}, tok(emp))
    expect(acc.status).toBe(201)
    expect(acc.body.contract).toMatchObject({ title: 'Kıdemli Avukat', dailySalary: '900', status: 'ACTIVE', occupation: 'LAWYER', employer: { name: boss.profile.username } })
    expect(new Date(acc.body.contract.nextPayAt).getTime() - Date.now()).toBeGreaterThan(23 * HOUR)
    expect(acc.body.contract.endsAt).not.toBeNull()
    expect(acc.body.events[0].kind).toBe('HIRED')

    const me = await emp.client.get('/players/me', tok(emp))
    expect(me.body.profile).toMatchObject({ occupation: 'Avukat', employer: boss.profile.username, jobTitle: 'Kıdemli Avukat' })
    const home = await emp.client.get('/home', tok(emp))
    expect(home.body.tasks.find((t: { id: string }) => t.id === 'job')).toMatchObject({ done: true, lockedUntilPhase: null, route: '/kariyer' })
    const agenda = await emp.client.get('/world/agenda', tok(emp))
    expect(agenda.body.some((e: { kind: string; title: string }) => e.kind === 'career.hired' && e.title.includes(emp.profile.username))).toBe(true)
    // Tek kişilik kadro doldu
    expect((await boss.client.get(`/careers/listings/${id}`, tok(boss))).body).toMatchObject({ status: 'FILLED', filled: 1 })
    const pub = await boss.client.get(`/careers/profile/${emp.profile.id}`, tok(boss))
    expect(pub.body.current).toMatchObject({ occupation: 'LAWYER', title: 'Kıdemli Avukat' })
    expect(JSON.stringify(pub.body)).not.toContain('900')
  })

  it('reddedilen, geri çekilen ve reddedilen teklif akışları', async () => {
    const boss = await registerCitizen(app)
    const b = await registerCitizen(app)
    const c = await registerCitizen(app)
    const d = await registerCitizen(app)
    const id = await listing(boss, { openings: 3 })
    const ab = await b.client.post(`/careers/listings/${id}/apply`, {}, tok(b))
    const ac = await c.client.post(`/careers/listings/${id}/apply`, {}, tok(c))
    const ad = await d.client.post(`/careers/listings/${id}/apply`, {}, tok(d))
    expect((await boss.client.post(`/careers/applications/${ab.body.id}/reject`, {}, tok(boss))).status).toBe(204)
    expect((await c.client.del(`/careers/applications/${ac.body.id}`, tok(c))).status).toBe(204)
    await boss.client.post(`/careers/applications/${ad.body.id}/offer`, {}, tok(boss))
    expect((await d.client.post(`/careers/applications/${ad.body.id}/decline`, {}, tok(d))).status).toBe(204)
    const statuses = await prisma.jobApplication.findMany({ where: { listingId: id }, select: { applicantId: true, status: true } })
    expect(Object.fromEntries(statuses.map((s) => [s.applicantId, s.status]))).toEqual({ [b.profile.id]: 'REJECTED', [c.profile.id]: 'WITHDRAWN', [d.profile.id]: 'DECLINED' })
    // Reddedilen aday tekrar başvurabilir
    expect((await b.client.post(`/careers/listings/${id}/apply`, {}, tok(b))).status).toBe(201)
  })

  it(`aynı anda en fazla ${MAX_PENDING_JOB_APPLICATIONS} açık başvuru`, async () => {
    const emp = await registerCitizen(app)
    for (let i = 0; i < MAX_PENDING_JOB_APPLICATIONS; i++) {
      const boss = await registerCitizen(app)
      expect((await emp.client.post(`/careers/listings/${await listing(boss)}/apply`, {}, tok(emp))).status).toBe(201)
    }
    const boss = await registerCitizen(app)
    const r = await emp.client.post(`/careers/listings/${await listing(boss)}/apply`, {}, tok(emp))
    expect(r.status).toBe(409)
    expect(r.body.error.code).toBe('TOO_MANY_APPLICATIONS')
  })

  it('süresi dolmuş teklif kabul edilemez', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await listing(boss)
    const ap = await emp.client.post(`/careers/listings/${id}/apply`, {}, tok(emp))
    await boss.client.post(`/careers/applications/${ap.body.id}/offer`, {}, tok(boss))
    await prisma.jobApplication.update({ where: { id: ap.body.id }, data: { offerExpiresAt: new Date(Date.now() - 1000) } })
    const r = await emp.client.post(`/careers/applications/${ap.body.id}/accept`, {}, tok(emp))
    expect(r.status).toBe(409)
    expect(r.body.error.code).toBe('OFFER_EXPIRED')
  })

  it('yeni işe geçen oyuncunun eski sözleşmesi orantılı son maaşla kapanır (tek etkin sözleşme)', async () => {
    const boss1 = await registerCitizen(app)
    const boss2 = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const first = await hire(boss1, emp, undefined, { dailySalary: 1000 })
    await rewind(first, 12 * HOUR)
    const before = await balance(emp)
    const second = await hire(boss2, emp, undefined, { dailySalary: 1200, occupation: 'ENGINEER', title: 'Mühendis' })
    const old = await prisma.employmentContract.findUniqueOrThrow({ where: { id: first } })
    expect(old).toMatchObject({ status: 'ENDED', endReason: 'REPLACED' })
    const paid = (await balance(emp)) - before
    expect(paid).toBeGreaterThanOrEqual(net(499n))
    expect(paid).toBeLessThanOrEqual(net(501n))
    expect(await prisma.employmentContract.count({ where: { employeeId: emp.profile.id, status: 'ACTIVE' } })).toBe(1)
    expect((await emp.client.get('/careers/me', tok(emp))).body.contract.id).toBe(second)
  })

  it('eşzamanlı iki teklif kabulü: tek etkin sözleşme; kadro aşılmaz', async () => {
    const boss1 = await registerCitizen(app)
    const boss2 = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const offers: string[] = []
    for (const boss of [boss1, boss2]) {
      const id = await listing(boss)
      const ap = await emp.client.post(`/careers/listings/${id}/apply`, {}, tok(emp))
      await boss.client.post(`/careers/applications/${ap.body.id}/offer`, {}, tok(boss))
      offers.push(ap.body.id)
    }
    const res = await Promise.all(offers.map((o) => emp.client.post(`/careers/applications/${o}/accept`, {}, tok(emp))))
    expect(res.every((r) => r.status === 201)).toBe(true)
    // İkisi de kabul edildi ama sırayla: biri diğerini REPLACED ile kapattı
    expect(await prisma.employmentContract.count({ where: { employeeId: emp.profile.id, status: 'ACTIVE' } })).toBe(1)

    // Tek kişilik kadroya iki aday aynı anda
    const boss = await registerCitizen(app)
    const x = await registerCitizen(app)
    const y = await registerCitizen(app)
    const id = await listing(boss, { openings: 1 })
    const apps: string[] = []
    for (const c of [x, y]) {
      const ap = await c.client.post(`/careers/listings/${id}/apply`, {}, tok(c))
      await boss.client.post(`/careers/applications/${ap.body.id}/offer`, {}, tok(boss))
      apps.push(ap.body.id)
    }
    const both = await Promise.all([x.client.post(`/careers/applications/${apps[0]}/accept`, {}, tok(x)), y.client.post(`/careers/applications/${apps[1]}/accept`, {}, tok(y))])
    expect(both.map((r) => r.status).sort()).toEqual([201, 409])
    expect(await prisma.employmentContract.count({ where: { listingId: id } })).toBe(1)
    expect((await prisma.jobListing.findUniqueOrThrow({ where: { id } })).filled).toBe(1)
  })
})

describe('Maaş bordrosu', () => {
  it('vadesi gelen maaş işverenden çalışana defterle ödenir; aynı dönem iki kez ödenmez', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 400 })
    await rewind(id, DAY + 60_000)
    const [b0, e0] = [await balance(boss), await balance(emp)]
    await Promise.all([payroll.runDue(), payroll.runDue()])
    await payroll.runDue()
    expect(await balance(emp)).toBe(e0 + net(400n))
    expect(await balance(boss)).toBe(b0 - 400n)
    // %5 gelir vergisi Devlet Hazinesi'ne gider; işlem üç satırlı ve dengeli
    const salaryTx = await prisma.ledgerTransaction.findFirstOrThrow({ where: { idempotencyKey: `salary:${id}:1` }, include: { entries: { include: { account: true } } } })
    expect(salaryTx.entries.find((e) => e.account.systemCode === 'STATE_TREASURY')?.amount).toBe(20n)
    const c = await prisma.employmentContract.findUniqueOrThrow({ where: { id } })
    expect(c).toMatchObject({ periodsPaid: 1, totalPaid: 400n, missedPayments: 0 })
    expect(c.nextPayAt.getTime()).toBeGreaterThan(Date.now())
    expect(await prisma.ledgerTransaction.count({ where: { idempotencyKey: { startsWith: `salary:${id}:` } } })).toBe(1)
    const tx = await emp.client.get('/economy/transactions', tok(emp))
    expect(tx.body[0]).toMatchObject({ type: 'SALARY', amount: String(net(400n)), counterparty: boss.profile.username })
    const me = await emp.client.get('/careers/me', tok(emp))
    expect(me.body.events[0].kind).toBe('PAID')
    expect((await ledger.health()).ok).toBe(true)
  })

  it('kesinti sonrası biriken dönemler sırayla işlenir', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 100 })
    await rewind(id, 3 * DAY + 60_000)
    const e0 = await balance(emp)
    expect(await payroll.runDue()).toBe(3)
    expect(await balance(emp)).toBe(e0 + 3n * net(100n))
  })

  it(`işveren ödeyemezse borç birikir; ${MAX_MISSED_PAYMENTS} dönem sonra sözleşme UNPAID ile biter; para yaratılmaz`, async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 1000 })
    await drain(boss, 500n)
    await rewind(id, DAY + 60_000)
    const e0 = await balance(emp)
    await payroll.runDue()
    let c = await prisma.employmentContract.findUniqueOrThrow({ where: { id } })
    expect(c).toMatchObject({ status: 'ACTIVE', missedPayments: 1, owed: 1000n })
    expect(await balance(emp)).toBe(e0)
    expect(await balance(boss)).toBe(500n)
    expect((await emp.client.get('/notifications', tok(emp))).body.items.some((n: { kind: string }) => n.kind === 'career.payment_missed')).toBe(true)

    await rewind(id, 2 * DAY)
    await payroll.runDue()
    c = await prisma.employmentContract.findUniqueOrThrow({ where: { id } })
    // Sözleşme biter; işverenin kalan 500 akı ödenmemiş maaştan tahsil edilir, kalan alacak kayıtlı kalır
    expect(c).toMatchObject({ status: 'ENDED', endReason: 'UNPAID', missedPayments: MAX_MISSED_PAYMENTS, owed: 2500n })
    expect(await balance(emp)).toBe(e0 + net(500n))
    expect(await balance(boss)).toBe(0n)
    // İşverene para gelince kalan alacak tahsil edilir
    await move(await registerCitizen(app), boss, 4000n)
    await payroll.runDue()
    expect((await prisma.employmentContract.findUniqueOrThrow({ where: { id } })).owed).toBe(0n)
    expect(await balance(emp)).toBe(e0 + net(500n) + net(2500n))
    expect(await balance(boss)).toBe(1500n)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('borç, bakiye yetince bir sonraki dönemde maaşla birlikte ödenir', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 2000 })
    await drain(boss, 1000n)
    await rewind(id, DAY + 60_000)
    await payroll.runDue()
    // İşverene gerçek bir transferle para gelir
    await move(await registerCitizen(app), boss, 5000n)
    const e0 = await balance(emp)
    await rewind(id, DAY)
    await payroll.runDue()
    expect(await balance(emp)).toBe(e0 + net(4000n))
    expect(await prisma.employmentContract.findUniqueOrThrow({ where: { id } })).toMatchObject({ owed: 0n, missedPayments: 0, status: 'ACTIVE' })
  })

  it('süreli sözleşme süre dolunca EXPIRED ile biter', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 100, durationDays: 2 })
    await rewind(id, 2 * DAY + 60_000)
    const e0 = await balance(emp)
    await payroll.runDue()
    expect(await prisma.employmentContract.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'ENDED', endReason: 'EXPIRED', periodsPaid: 2 })
    expect(await balance(emp)).toBe(e0 + 2n * net(100n))
  })
})

describe('Sözleşme yönetimi', () => {
  it('istifada geçen sürenin maaşı orantılı ödenir', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 2400 })
    await rewind(id, 6 * HOUR)
    const e0 = await balance(emp)
    const r = await emp.client.post(`/careers/contracts/${id}/resign`, {}, tok(emp))
    expect(r.status).toBe(201)
    expect(r.body.contract).toBeNull()
    expect(r.body.history[0]).toMatchObject({ id, endReason: 'RESIGNED' })
    const paid = (await balance(emp)) - e0
    expect(paid).toBeGreaterThanOrEqual(net(599n))
    expect(paid).toBeLessThanOrEqual(net(601n))
    expect((await emp.client.post(`/careers/contracts/${id}/resign`, {}, tok(emp))).status).toBe(409)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('işten çıkarma: yalnızca işveren; gerekçe zorunlu; çalışana bildirim gider', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const other = await registerCitizen(app)
    const id = await hire(boss, emp)
    expect((await other.client.post(`/careers/contracts/${id}/fire`, { reason: 'Keyfi karar' }, tok(other))).status).toBe(403)
    expect((await boss.client.post(`/careers/contracts/${id}/fire`, { reason: '' }, tok(boss))).status).toBe(400)
    const r = await boss.client.post(`/careers/contracts/${id}/fire`, { reason: 'Performans yetersiz' }, tok(boss))
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ status: 'ENDED', endReason: 'FIRED' })
    expect((await emp.client.get('/notifications', tok(emp))).body.items.some((n: { kind: string }) => n.kind === 'career.contract_ended')).toBe(true)
    const me = await emp.client.get('/players/me', tok(emp))
    expect(me.body.profile).toMatchObject({ occupation: null, employer: null, jobTitle: null })
  })

  it('terfi: pozisyon ve maaş artışı; maaş düşürülemez; çalışan kendine zam yapamaz', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { dailySalary: 500 })
    expect((await emp.client.post(`/careers/contracts/${id}/promote`, { dailySalary: 9000 }, tok(emp))).status).toBe(403)
    const down = await boss.client.post(`/careers/contracts/${id}/promote`, { dailySalary: 400 }, tok(boss))
    expect(down.status).toBe(400)
    expect(down.body.error.code).toBe('SALARY_DECREASE')
    const up = await boss.client.post(`/careers/contracts/${id}/promote`, { title: 'Yazı İşleri Müdürü', dailySalary: 800 }, tok(boss))
    expect(up.status).toBe(201)
    expect(up.body).toMatchObject({ title: 'Yazı İşleri Müdürü', dailySalary: '800' })
    const me = await emp.client.get('/careers/me', tok(emp))
    expect(me.body.events[0].kind).toBe('PROMOTED')
    expect((await emp.client.get('/notifications', tok(emp))).body.items.some((n: { kind: string }) => n.kind === 'career.promoted')).toBe(true)
  })

  it('işveren değerlendirmesi: en az 24 saat sonra, sözleşme başına bir kez; puan işveren kartına yansır', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp)
    const early = await emp.client.post(`/careers/contracts/${id}/review`, { rating: 5, comment: 'Harika' }, tok(emp))
    expect(early.status).toBe(409)
    expect(early.body.error.code).toBe('REVIEW_TOO_EARLY')
    await rewind(id, 25 * HOUR)
    expect((await boss.client.post(`/careers/contracts/${id}/review`, { rating: 1, comment: 'Sahte' }, tok(boss))).status).toBe(404)
    const ok = await emp.client.post(`/careers/contracts/${id}/review`, { rating: 4, comment: 'Maaşlar zamanında' }, tok(emp))
    expect(ok.status).toBe(201)
    expect(ok.body.canReview).toBe(false)
    expect(ok.body.employer).toMatchObject({ rating: 4, reviewCount: 1 })
    expect((await emp.client.post(`/careers/contracts/${id}/review`, { rating: 5, comment: '' }, tok(emp))).status).toBe(409)
    const list = await emp.client.get(`/careers/reviews/PLAYER/${boss.profile.id}`, tok(emp))
    expect(list.body[0]).toMatchObject({ rating: 4, comment: 'Maaşlar zamanında', reviewer: { username: emp.profile.username } })
  })

  it('hanedan işvereni: maaş kasadan ödenir; hanedan dağılınca sözleşmeler orantılı ödemeyle kapanır', async () => {
    const head = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const d = await head.client.post('/dynasties', { name: `Bordro ${randomUUID().replace(/[^a-f]/g, '').slice(0, 8)}`, emblem: 5 }, tok(head))
    const dynastyId = d.body.dynasty.id as string
    await head.client.post(`/dynasties/${dynastyId}/treasury/deposit`, { amount: 3000, idempotencyKey: randomUUID() }, tok(head))
    const l = await head.client.post('/careers/listings', { employerType: 'DYNASTY', dynastyId, occupation: 'SECURITY', title: 'Muhafız', dailySalary: 1000, openings: 1 }, tok(head))
    const id = await hire(head, emp, l.body.id)
    await rewind(id, DAY + 60_000)
    const e0 = await balance(emp)
    await payroll.runDue()
    expect(await balance(emp)).toBe(e0 + net(1000n))
    const treasury = () => prisma.account.findUniqueOrThrow({ where: { dynastyId_kind: { dynastyId, kind: 'MAIN' } } })
    expect((await treasury()).balance).toBe(2000n)

    // Hanedan dağılır (reis son üye)
    await rewind(id, 12 * HOUR)
    const h0 = await balance(head)
    const r = await head.client.post(`/dynasties/${dynastyId}/leave`, {}, tok(head))
    expect([200, 201]).toContain(r.status)
    const c = await prisma.employmentContract.findUniqueOrThrow({ where: { id } })
    expect(c).toMatchObject({ status: 'ENDED', endReason: 'EMPLOYER_DISSOLVED' })
    const finalGross = c.totalPaid - 1000n
    expect(finalGross).toBeGreaterThanOrEqual(499n)
    expect(finalGross).toBeLessThanOrEqual(501n)
    expect((await balance(emp)) - e0 - net(1000n)).toBe(net(finalGross))
    expect((await treasury()).balance).toBe(0n)
    expect((await balance(head)) - h0).toBe(2000n - finalGross)
    expect((await ledger.health()).ok).toBe(true)
  })

  it('işveren paneli: ilanlar, bekleyen başvurular ve çalışanlar', async () => {
    const boss = await registerCitizen(app)
    const emp = await registerCitizen(app)
    const id = await hire(boss, emp, undefined, { openings: 2 })
    const dash = await boss.client.get('/careers/employer', tok(boss))
    expect(dash.body.employers[0]).toMatchObject({ type: 'PLAYER', id: boss.profile.id })
    expect(dash.body.employees.map((e: { id: string }) => e.id)).toEqual([id])
    expect(dash.body.employees[0].canManage).toBe(true)
    expect(dash.body.listings[0]).toMatchObject({ filled: 1, openings: 2, status: 'OPEN' })
    expect(await balance(emp)).toBe(BigInt(STARTING_GRANT))
  })
})
