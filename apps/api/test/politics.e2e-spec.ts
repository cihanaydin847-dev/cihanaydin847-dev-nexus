// Siyaset: partiler (kuruluş, üyelik, başvuru, yönetim kurulu, devir, kasa, parti sohbeti), seçimler (adaylık,
// uygunluk, gizli ve tek oy, D'Hondt sayımı, boş sandalye, doğrudan seçim, beraberlik, Merkez Bankası tarafsızlığı),
// meclis (meclis başkanı, güven oylaması, bütçe, vergi, gensoru, süre dolumu, geri çekme, gündemden çıkarma),
// hükümet (atama, kamu ödemesi ve çıkar çatışması, ihale, rapor, istifa), faiz politikası ve profil.
// Gerçek API + PostgreSQL + Redis. Seçimler ayrı test sezonlarında, zaman alanları doğrudan ayarlanarak çalıştırılır.
import { randomUUID } from 'node:crypto'
import type { INestApplication } from '@nestjs/common'
import { CANDIDACY_FEE, PARTY_FOUNDING_FEE, PARLIAMENT_SEATS, dhondt, lawOutcome } from '@hanedan/shared'
import { bootApp, registerCitizen } from './helpers.js'
import type { PrismaService } from '../src/core/prisma.service.js'
import { LedgerService } from '../src/economy/ledger.service.js'
import { ElectionsService } from '../src/politics/elections.service.js'
import { ParliamentService } from '../src/politics/parliament.service.js'
import { GovernmentService } from '../src/politics/government.service.js'

let app: INestApplication
let prisma: PrismaService
let ledger: LedgerService
let elections: ElectionsService
let parliament: ParliamentService
let government: GovernmentService

beforeAll(async () => {
  ;({ app, prisma } = await bootApp())
  ledger = app.get(LedgerService)
  elections = app.get(ElectionsService)
  parliament = app.get(ParliamentService)
  government = app.get(GovernmentService)
})
afterAll(async () => {
  await app.close()
})

type Citizen = Awaited<ReturnType<typeof registerCitizen>>
const tok = (c: Citizen) => c.tokens.accessToken
const key = () => randomUUID()
const rnd = () => Math.random().toString(36).slice(2, 8)
const H = 3_600_000
const acc = (c: Citizen) => prisma.account.findUniqueOrThrow({ where: { playerId_kind: { playerId: c.profile.id, kind: 'MAIN' } } })
const balance = async (c: Citizen) => (await acc(c)).balance
const sys = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { systemCode: code } })).balance
const letters = () => Array.from({ length: 4 }, () => 'ABCDEFGHJKLMNPRSTUVYZ'[Math.floor(Math.random() * 21)]).join('')

async function mint(accountId: string, amount: bigint) {
  const m = await prisma.account.findUniqueOrThrow({ where: { systemCode: 'MINT' } })
  await prisma.$transaction((tx) => ledger.post(tx, { type: 'ADMIN_ADJUSTMENT', idempotencyKey: `test-fund:${randomUUID()}`, description: 'test', lines: [{ accountId: m.id, amount: -amount }, { accountId, amount }] }))
}
const fund = async (c: Citizen, amount: bigint) => mint((await acc(c)).id, amount)
async function ledgerOk() {
  expect((await ledger.health()).ok).toBe(true)
}
/** Vatandaşlık tarihi geriye alınmış (seçmen olabilen) vatandaş */
async function voter(money = 20_000n) {
  const c = await registerCitizen(app)
  await prisma.playerProfile.update({ where: { id: c.profile.id }, data: { joinedAt: new Date(Date.now() - 30 * 24 * H) } })
  if (money > 0n) await fund(c, money)
  return c
}
async function party(c: Citizen, extra: Record<string, unknown> = {}) {
  const r = await c.client.post('/politics/parties', { name: `Parti ${rnd()}`, abbreviation: letters(), color: '#2E86C1', ideology: 'Merkez', charter: 'Tüzük metni', program: 'Program metni', idempotencyKey: key(), ...extra }, tok(c))
  if (r.status !== 201) throw new Error(`parti kurulamadı: ${r.status} ${JSON.stringify(r.body)}`)
  return r.body as { id: string; name: string; abbreviation: string }
}
/** Ayrı bir test sezonunda, adaylık döneminde bir seçim */
async function freshElection(kind: 'PARLIAMENT' | 'GOVERNOR' | 'CENTRAL_BANK', seats = PARLIAMENT_SEATS) {
  const now = Date.now()
  const s = await prisma.season.create({ data: { number: 10_000 + Math.floor(Math.random() * 1_000_000), startsAt: new Date(now - 20 * 24 * H), endsAt: new Date(now + 10 * 24 * H), status: 'FINISHED' } })
  return prisma.election.create({ data: { seasonId: s.id, kind, seats: kind === 'PARLIAMENT' ? seats : null, candidacyOpensAt: new Date(now - H), votingOpensAt: new Date(now + 2 * H), votingClosesAt: new Date(now + 4 * H) } })
}
const openVoting = (id: string) => prisma.election.update({ where: { id }, data: { candidacyOpensAt: new Date(Date.now() - 3 * H), votingOpensAt: new Date(Date.now() - H) } })
const closeVoting = (id: string) => prisma.election.update({ where: { id }, data: { candidacyOpensAt: new Date(Date.now() - 5 * H), votingOpensAt: new Date(Date.now() - 3 * H), votingClosesAt: new Date(Date.now() - 1000) } })
const run = async (id: string) => {
  await closeVoting(id)
  await elections.count(id)
}

// ===========================================================================
// Saf kurallar
// ===========================================================================

describe('Kurallar', () => {
  it('D’Hondt: liste uzunluğu sınırı ve boş sandalye', () => {
    const r = dhondt([{ id: 'A', votes: 6, cap: 10 }, { id: 'B', votes: 3, cap: 10 }, { id: 'C', votes: 1, cap: 10 }], 5)
    expect([r.get('A'), r.get('B'), r.get('C')]).toEqual([4, 1, 0])
    const capped = dhondt([{ id: 'A', votes: 6, cap: 1 }, { id: 'B', votes: 3, cap: 1 }], 5)
    expect([capped.get('A'), capped.get('B')]).toEqual([1, 1])
    expect(dhondt([{ id: 'A', votes: 0, cap: 3 }], 3).get('A')).toBe(0)
  })
  it('salt çoğunluk: erken kabul, erken ret, süre sonu', () => {
    expect(lawOutcome({ yes: 3, no: 0, abstain: 0, seats: 5, expired: false })).toBe('PASSED')
    expect(lawOutcome({ yes: 2, no: 0, abstain: 0, seats: 5, expired: false })).toBe(null)
    expect(lawOutcome({ yes: 0, no: 2, abstain: 1, seats: 5, expired: false })).toBe('REJECTED')
    expect(lawOutcome({ yes: 2, no: 1, abstain: 0, seats: 5, expired: true })).toBe('REJECTED')
    expect(lawOutcome({ yes: 2, no: 0, abstain: 0, seats: 4, expired: false })).toBe(null)
  })
})

// ===========================================================================
// Partiler
// ===========================================================================

describe('Partiler', () => {
  it('kuruluş harcı hazineye; ad ve kısaltma benzersiz; tek parti kuralı', async () => {
    const a = await voter()
    const t0 = await sys('STATE_TREASURY')
    const b0 = await balance(a)
    const p = await party(a, { name: `Halk Birliği ${rnd()}` })
    expect(b0 - (await balance(a))).toBe(BigInt(PARTY_FOUNDING_FEE))
    expect((await sys('STATE_TREASURY')) - t0).toBe(BigInt(PARTY_FOUNDING_FEE))
    const d = await a.client.get(`/politics/parties/${p.id}`, tok(a))
    expect(d.body.viewer.isChair).toBe(true)
    expect(d.body.treasury.balance).toBe('0')
    const b = await voter()
    const dup = await b.client.post('/politics/parties', { name: p.name.toUpperCase(), abbreviation: letters(), color: '#2E86C1', idempotencyKey: key() }, tok(b))
    expect(dup.body.error.code).toBe('NAME_TAKEN')
    const dupAbbr = await b.client.post('/politics/parties', { name: `Başka ${rnd()}`, abbreviation: p.abbreviation, color: '#2E86C1', idempotencyKey: key() }, tok(b))
    expect(dupAbbr.body.error.code).toBe('ABBREVIATION_TAKEN')
    const second = await a.client.post('/politics/parties', { name: `İkinci ${rnd()}`, abbreviation: letters(), color: '#2E86C1', idempotencyKey: key() }, tok(a))
    expect(second.body.error.code).toBe('ALREADY_IN_PARTY')
    await ledgerOk()
  })

  it('serbest ve onaylı üyelik, yönetim kurulu, çıkarma, devir, ayrılma; parti sohbeti yalnızca üyelere', async () => {
    const chair = await voter()
    const p = await party(chair, { joinPolicy: 'APPROVAL' })
    const m1 = await voter()
    const m2 = await voter()
    const out = await voter()
    let r = await m1.client.post(`/politics/parties/${p.id}/join`, {}, tok(m1))
    expect(r.body.viewer.pending).toBe(true)
    expect((await m1.client.get(`/chat/party:${p.id}/messages`, tok(m1))).status).toBe(404)
    r = await chair.client.post(`/politics/parties/${p.id}/applications/${m1.profile.id}/accept`, {}, tok(chair))
    expect(r.body.roster.map((x: { player: { id: string } }) => x.player.id)).toContain(m1.profile.id)
    await m2.client.post(`/politics/parties/${p.id}/join`, {}, tok(m2))
    r = await chair.client.post(`/politics/parties/${p.id}/applications/${m2.profile.id}/reject`, {}, tok(chair))
    expect(r.body.applications).toHaveLength(0)
    // sohbet
    const sent = await m1.client.post(`/chat/party:${p.id}/messages`, { body: 'Kongre yarın', clientId: `c${rnd()}xxxx` }, tok(m1))
    expect(sent.status).toBe(201)
    expect((await chair.client.get(`/chat/party:${p.id}/messages`, tok(chair))).body.messages.at(-1).body).toBe('Kongre yarın')
    expect((await out.client.get(`/chat/party:${p.id}/messages`, tok(out))).status).toBe(404)
    const channels = await m1.client.get('/chat/channels', tok(m1))
    expect(channels.body.some((c: { kind: string }) => c.kind === 'PARTY')).toBe(true)
    // görev, devir
    r = await chair.client.patch(`/politics/parties/${p.id}/members/${m1.profile.id}`, { role: 'BOARD' }, tok(chair))
    expect(r.body.roster.find((x: { player: { id: string } }) => x.player.id === m1.profile.id).role).toBe('BOARD')
    expect((await chair.client.post(`/politics/parties/${p.id}/leave`, {}, tok(chair))).body.error.code).toBe('CHAIR_CANNOT_LEAVE')
    r = await chair.client.post(`/politics/parties/${p.id}/handover`, { playerId: m1.profile.id }, tok(chair))
    expect(r.body.chair.id).toBe(m1.profile.id)
    expect(r.body.viewer.role).toBe('BOARD')
    // yönetim kurulu üyesi yönetim kurulu üyesini çıkaramaz; genel başkan çıkarır
    r = await m1.client.del(`/politics/parties/${p.id}/members/${chair.profile.id}`, tok(m1))
    expect(r.status).toBe(200)
    expect((await chair.client.get(`/chat/party:${p.id}/messages`, tok(chair))).status).toBe(404)
    await out.client.post(`/politics/parties/${p.id}/join`, {}, tok(out))
    r = await out.client.post(`/politics/parties/${p.id}/leave`, {}, tok(out))
    expect(r.body.viewer.pending).toBe(false)
  })

  it('bağış (transfer vergisi bağışçıdan) ve üyeye ödeme (gelir vergisi); üye olmayana ödeme yok', async () => {
    const chair = await voter()
    const p = await party(chair)
    const donor = await voter()
    const member = await voter()
    await member.client.post(`/politics/parties/${p.id}/join`, {}, tok(member))
    const d0 = await balance(donor)
    const k = key()
    let r = await donor.client.post(`/politics/parties/${p.id}/donate`, { amount: 1000, idempotencyKey: k }, tok(donor))
    await donor.client.post(`/politics/parties/${p.id}/donate`, { amount: 1000, idempotencyKey: k }, tok(donor))
    expect(d0 - (await balance(donor))).toBe(1010n)
    r = await chair.client.get(`/politics/parties/${p.id}`, tok(chair))
    expect(r.body.treasury.balance).toBe('1000')
    const m0 = await balance(member)
    r = await chair.client.post(`/politics/parties/${p.id}/payout`, { username: member.profile.username, amount: 400, note: 'Miting gideri', idempotencyKey: key() }, tok(chair))
    expect(r.body.treasury.balance).toBe('600')
    expect((await balance(member)) - m0).toBe(380n)
    r = await chair.client.post(`/politics/parties/${p.id}/payout`, { username: donor.profile.username, amount: 100, idempotencyKey: key() }, tok(chair))
    expect(r.body.error.code).toBe('NOT_MEMBER')
    r = await member.client.post(`/politics/parties/${p.id}/payout`, { username: member.profile.username, amount: 100, idempotencyKey: key() }, tok(member))
    expect(r.status).toBe(403)
    await ledgerOk()
  })
})

// ===========================================================================
// Seçimler, meclis, hükümet (tek akış: sonraki adımlar önceki seçimin meclisini kullanır)
// ===========================================================================

describe('Seçim → meclis → hükümet', () => {
  const S: { a: Citizen[]; b: Citizen[]; c: Citizen[]; pa: { id: string }; pb: { id: string }; pc: { id: string }; electionId: string; outsider: Citizen } = {} as never

  it('meclis seçimi: adaylık kuralları, ücret, liste sırası, gizli ve tek oy, D’Hondt sayımı, boş sandalye', async () => {
    const e = await freshElection('PARLIAMENT', 6)
    S.electionId = e.id
    S.a = [await voter(), await voter(), await voter(), await voter()]
    S.b = [await voter(), await voter()]
    S.c = [await voter()]
    S.pa = await party(S.a[0]!)
    S.pb = await party(S.b[0]!)
    S.pc = await party(S.c[0]!)
    for (const m of S.a.slice(1)) await m.client.post(`/politics/parties/${S.pa.id}/join`, {}, tok(m))
    await S.b[1]!.client.post(`/politics/parties/${S.pb.id}/join`, {}, tok(S.b[1]!))
    S.outsider = await voter()

    // partisiz aday olamaz; yeni vatandaş aday olamaz
    let r = await S.outsider.client.post(`/politics/elections/${e.id}/candidacy`, { platform: '', idempotencyKey: key() }, tok(S.outsider))
    expect(r.body.error.code).toBe('PARTY_REQUIRED')
    const fresh = await registerCitizen(app)
    await fund(fresh, 5000n)
    await fresh.client.post(`/politics/parties/${S.pc.id}/join`, {}, tok(fresh))
    r = await fresh.client.post(`/politics/elections/${e.id}/candidacy`, { platform: '', idempotencyKey: key() }, tok(fresh))
    expect(r.status).toBe(403)

    const t0 = await sys('STATE_TREASURY')
    for (const m of [...S.a, ...S.b, ...S.c]) {
      r = await m.client.post(`/politics/elections/${e.id}/candidacy`, { platform: 'Daha çok iş, daha az vergi', idempotencyKey: key() }, tok(m))
      expect(r.status).toBe(201)
    }
    expect((await sys('STATE_TREASURY')) - t0).toBe(BigInt(CANDIDACY_FEE * 7))
    // tekrar başvuru ikinci kez ücret almaz
    r = await S.a[1]!.client.post(`/politics/elections/${e.id}/candidacy`, { platform: '', idempotencyKey: key() }, tok(S.a[1]!))
    expect(r.body.viewer.candidacy.status).toBe('ACTIVE')
    expect((await sys('STATE_TREASURY')) - t0).toBe(BigInt(CANDIDACY_FEE * 7))

    // genel başkan sırayı değiştirir ve bir adayı çıkarır; üye listeyi düzenleyemez
    const d = await S.a[0]!.client.get(`/politics/elections/${e.id}`, tok(S.a[0]!))
    expect(d.body.viewer.managesListOf).toBe(S.pa.id)
    const listA = d.body.list.filter((c: { party: { id: string } }) => c.party?.id === S.pa.id)
    const order = [listA[3].id, listA[0].id, listA[1].id, listA[2].id]
    r = await S.a[0]!.client.post(`/politics/elections/${e.id}/list`, { candidateIds: order }, tok(S.a[0]!))
    expect(r.body.list.find((c: { id: string }) => c.id === listA[3].id).listRank).toBe(1)
    expect((await S.a[1]!.client.post(`/politics/elections/${e.id}/list`, { candidateIds: order }, tok(S.a[1]!))).status).toBe(403)
    r = await S.a[0]!.client.del(`/politics/elections/${e.id}/candidates/${listA[2].id}`, tok(S.a[0]!))
    expect(r.body.list.filter((c: { party: { id: string }; status: string }) => c.party?.id === S.pa.id && c.status === 'ACTIVE')).toHaveLength(3)

    // adaylık döneminde oy yok
    expect((await S.outsider.client.post(`/politics/elections/${e.id}/vote`, { partyId: S.pa.id }, tok(S.outsider))).body.error.code).toBe('NOT_VOTING_PHASE')
    await openVoting(e.id)
    expect((await S.outsider.client.post(`/politics/elections/${e.id}/candidacy`, { platform: '', idempotencyKey: key() }, tok(S.outsider))).body.error.code).toBe('NOT_CANDIDACY_PHASE')

    // oylar: A 6, B 3, C 1 (+ yeni vatandaş oy kullanamaz)
    const voters = [...S.a, ...S.b, ...S.c, S.outsider, await voter(0n), await voter(0n), await voter(0n)]
    const picks = [S.pa, S.pa, S.pa, S.pa, S.pa, S.pa, S.pb, S.pb, S.pb, S.pc, S.pa, S.pc, S.pb]
    const choices = voters.map((v, i) => ({ v, p: picks[i]! }))
    // A:4 üye + 2 = 6 ... hesap: A 6, B 3, C 1 → ilk 10 seçmen
    const ten = choices.slice(0, 10)
    await Promise.all(ten.map(({ v, p }) => v.client.post(`/politics/elections/${e.id}/vote`, { partyId: p.id }, tok(v))))
    r = await S.a[0]!.client.post(`/politics/elections/${e.id}/vote`, { partyId: S.pb.id }, tok(S.a[0]!))
    expect(r.body.error.code).toBe('ALREADY_VOTED')
    expect((await fresh.client.post(`/politics/elections/${e.id}/vote`, { partyId: S.pa.id }, tok(fresh))).status).toBe(403)
    // aynı anda iki oy: yalnızca biri sayılır
    const dbl = await voter(0n)
    const both = await Promise.all([dbl.client.post(`/politics/elections/${e.id}/vote`, { partyId: S.pc.id }, tok(dbl)), dbl.client.post(`/politics/elections/${e.id}/vote`, { partyId: S.pc.id }, tok(dbl))])
    expect(both.map((x) => x.status).sort()).toEqual([200, 409])
    const view = await S.outsider.client.get(`/politics/elections/${e.id}`, tok(S.outsider))
    expect(view.body.turnout).toBe(11)
    expect(view.body.results).toBe(null)
    expect(view.body.viewer.voted).toBe(true)
    // oy satırı seçmen kimliği taşımaz ve değiştirilemez
    const cols = await prisma.$queryRaw<Array<{ column_name: string }>>`SELECT column_name FROM information_schema.columns WHERE table_name = 'votes'`
    expect(cols.map((c) => c.column_name).sort()).toEqual(['candidate_id', 'election_id', 'id', 'party_id'])
    await expect(prisma.vote.deleteMany({ where: { electionId: e.id } })).rejects.toThrow()

    // sayım: 6 sandalye; A 6 oy (3 aday), B 3 oy (2 aday), C 2 oy (1 aday) → D'Hondt: A 3 (liste sınırı), B 2, C 1
    await run(e.id)
    const res = await S.outsider.client.get(`/politics/elections/${e.id}`, tok(S.outsider))
    expect(res.body.phase).toBe('COUNTED')
    const seats = Object.fromEntries(res.body.results.map((x: { party: { id: string }; seats: number }) => [x.party.id, x.seats]))
    expect(seats[S.pa.id]).toBe(3)
    expect(seats[S.pb.id]).toBe(2)
    expect(seats[S.pc.id]).toBe(1)
    expect(res.body.vacantSeats).toBe(0)
    const mps = await prisma.officeTerm.findMany({ where: { office: 'MP', endedAt: null } })
    expect(mps).toHaveLength(6)
    // liste sırası uygulandı: A'nın 1. sıradaki adayı (eski 4. üye) seçildi, çıkarılan aday seçilmedi
    expect(mps.some((m) => m.playerId === S.a[3]!.profile.id)).toBe(true)
    expect(mps.some((m) => m.playerId === S.a[2]!.profile.id)).toBe(false)
    // ikinci sayım bir şey değiştirmez
    await elections.count(e.id)
    expect(await prisma.officeTerm.count({ where: { office: 'MP', endedAt: null } })).toBe(6)
    await ledgerOk()
  })

  it('doğrudan seçimler: en çok oy kazanır, eşitlikte önce başvuran; Merkez Bankası adayı partisiz olmalı; oy yoksa makam boş', async () => {
    const g = await freshElection('GOVERNOR')
    const x = await voter()
    const y = await voter()
    await x.client.post(`/politics/elections/${g.id}/candidacy`, { platform: 'Yeşil şehir', idempotencyKey: key() }, tok(x))
    await y.client.post(`/politics/elections/${g.id}/candidacy`, { platform: 'Güvenli şehir', idempotencyKey: key() }, tok(y))
    await openVoting(g.id)
    const d = await x.client.get(`/politics/elections/${g.id}`, tok(x))
    const cx = d.body.list.find((c: { player: { id: string } }) => c.player.id === x.profile.id).id
    const cy = d.body.list.find((c: { player: { id: string } }) => c.player.id === y.profile.id).id
    await x.client.post(`/politics/elections/${g.id}/vote`, { candidateId: cx }, tok(x))
    await y.client.post(`/politics/elections/${g.id}/vote`, { candidateId: cy }, tok(y))
    expect((await x.client.post(`/politics/elections/${g.id}/vote`, { partyId: S.pa.id }, tok(x))).status).toBeGreaterThanOrEqual(400)
    await run(g.id)
    const gov = await prisma.officeTerm.findFirstOrThrow({ where: { office: 'GOVERNOR', endedAt: null } })
    expect(gov.playerId).toBe(x.profile.id)
    const res = await y.client.get(`/politics/elections/${g.id}`, tok(y))
    expect(res.body.list.find((c: { id: string }) => c.id === cx).votes).toBe(1)

    const cb = await freshElection('CENTRAL_BANK')
    const partisan = S.b[1]!
    const r = await partisan.client.post(`/politics/elections/${cb.id}/candidacy`, { platform: '', idempotencyKey: key() }, tok(partisan))
    expect(r.body.error.code).toBe('PARTISAN')
    const banker = await voter()
    await banker.client.post(`/politics/elections/${cb.id}/candidacy`, { platform: 'Fiyat istikrarı', idempotencyKey: key() }, tok(banker))
    // aday seçim sonuçlanana kadar partiye giremez
    expect((await banker.client.post(`/politics/parties/${S.pa.id}/join`, {}, tok(banker))).body.error.code).toBe('OFFICE_FORBIDS_PARTY')
    await openVoting(cb.id)
    const cd = await banker.client.get(`/politics/elections/${cb.id}`, tok(banker))
    await banker.client.post(`/politics/elections/${cb.id}/vote`, { candidateId: cd.body.list[0].id }, tok(banker))
    await run(cb.id)
    expect((await prisma.officeTerm.findFirstOrThrow({ where: { office: 'CENTRAL_BANK_GOVERNOR', endedAt: null } })).playerId).toBe(banker.profile.id)
    expect((await banker.client.post(`/politics/parties/${S.pa.id}/join`, {}, tok(banker))).body.error.code).toBe('OFFICE_FORBIDS_PARTY')
    ;(S as Record<string, unknown>).banker = banker
    ;(S as Record<string, unknown>).governor = x

    // oy almayan seçim: makam boşalır (önceki vali görevden düşer)
    const empty = await freshElection('GOVERNOR')
    await run(empty.id)
    expect(await prisma.officeTerm.count({ where: { office: 'GOVERNOR', endedAt: null } })).toBe(0)
    const old = await prisma.officeTerm.findFirstOrThrow({ where: { office: 'GOVERNOR', playerId: x.profile.id } })
    expect(old.endReason).toBe('ELECTION')
  })

  it('meclis başkanı ve güven oylaması: yalnızca milletvekilleri teklif eder ve oy verir; salt çoğunlukla erken karar', async () => {
    const [a0, a1, a3] = [S.a[0]!, S.a[1]!, S.a[3]!]
    const mps = (await prisma.officeTerm.findMany({ where: { office: 'MP', endedAt: null } })).map((t) => t.playerId)
    const mpCitizens = [...S.a, ...S.b, ...S.c].filter((c) => mps.includes(c.profile.id))
    expect(mpCitizens).toHaveLength(6)
    const [m0, m1, m2, m3] = mpCitizens
    let r = await S.outsider.client.post('/politics/laws', { kind: 'GENERAL', title: 'Dışarıdan teklif', body: 'Bu teklif milletvekili olmayan birinden geliyor.' }, tok(S.outsider))
    expect(r.status).toBe(403)
    r = await m0!.client.post('/politics/laws', { kind: 'SPEAKER', title: 'Meclis Başkanı seçimi', playerId: m1!.profile.id }, tok(m0!))
    expect(r.status).toBe(201)
    const speakerLaw = r.body.id
    r = await m2!.client.post('/politics/laws', { kind: 'SPEAKER', title: 'İkinci aday', playerId: m2!.profile.id }, tok(m2!))
    expect(r.body.error.code).toBe('OPEN_LAW_EXISTS')
    expect((await S.outsider.client.post(`/politics/laws/${speakerLaw}/vote`, { choice: 'YES' }, tok(S.outsider))).status).toBe(403)
    await m0!.client.post(`/politics/laws/${speakerLaw}/vote`, { choice: 'YES' }, tok(m0!))
    await m1!.client.post(`/politics/laws/${speakerLaw}/vote`, { choice: 'YES' }, tok(m1!))
    expect((await m1!.client.post(`/politics/laws/${speakerLaw}/vote`, { choice: 'NO' }, tok(m1!))).body.error.code).toBe('ALREADY_VOTED')
    r = await m2!.client.post(`/politics/laws/${speakerLaw}/vote`, { choice: 'YES' }, tok(m2!))
    expect(r.body.status).toBe('VOTING') // 3/6 salt çoğunluk değil
    r = await m3!.client.post(`/politics/laws/${speakerLaw}/vote`, { choice: 'YES' }, tok(m3!))
    expect(r.body.status).toBe('PASSED')
    expect(r.body.votes).toHaveLength(4)
    expect((await prisma.officeTerm.findFirstOrThrow({ where: { office: 'SPEAKER', endedAt: null } })).playerId).toBe(m1!.profile.id)

    // güven oylaması: meclis başkanı aynı anda hükümet başkanı olamaz
    r = await m0!.client.post('/politics/laws', { kind: 'CONFIDENCE', title: 'Güven oylaması', playerId: m1!.profile.id }, tok(m0!))
    expect(r.body.error.code).toBe('HAS_OFFICE')
    r = await m0!.client.post('/politics/laws', { kind: 'CONFIDENCE', title: 'Güven oylaması', playerId: m0!.profile.id }, tok(m0!))
    const conf = r.body.id
    for (const m of [m0, m1, m2, m3]) await m!.client.post(`/politics/laws/${conf}/vote`, { choice: 'YES' }, tok(m!))
    expect((await prisma.officeTerm.findFirstOrThrow({ where: { office: 'PRIME_MINISTER', endedAt: null } })).playerId).toBe(m0!.profile.id)
    ;(S as Record<string, unknown>).pm = m0
    ;(S as Record<string, unknown>).speaker = m1
    ;(S as Record<string, unknown>).mps = mpCitizens
    void a0
    void a1
    void a3
  })

  it('hükümet: bakan atama, bütçe kanunu (hazineden), kamu ödemesi ve çıkar çatışması, vergi kanunu', async () => {
    const pm = (S as Record<string, unknown>).pm as Citizen
    const mps = (S as Record<string, unknown>).mps as Citizen[]
    const econ = await voter()
    let r = await mps[2]!.client.post('/politics/government/appoint', { office: 'MINISTER_ECONOMY', username: econ.profile.username }, tok(mps[2]!))
    expect(r.status).toBe(403)
    r = await pm.client.post('/politics/government/appoint', { office: 'MINISTER_ECONOMY', username: econ.profile.username }, tok(pm))
    expect(r.body.offices.find((o: { office: string }) => o.office === 'MINISTER_ECONOMY').holder.id).toBe(econ.profile.id)
    const banker = (S as Record<string, unknown>).banker as Citizen
    r = await pm.client.post('/politics/government/appoint', { office: 'MINISTER_MEDIA', username: banker.profile.username }, tok(pm))
    expect(r.body.error.code).toBe('HAS_OFFICE')

    // bütçe: yalnızca hükümet başkanı; hazinede yoksa yazılamaz
    const treasuryId = (await prisma.account.findUniqueOrThrow({ where: { systemCode: 'STATE_TREASURY' } })).id
    r = await mps[2]!.client.post('/politics/laws', { kind: 'BUDGET', title: 'Bütçe', allocations: { MINISTER_ECONOMY: 1000 } }, tok(mps[2]!))
    expect(r.status).toBe(403)
    const tr = await sys('STATE_TREASURY')
    r = await pm.client.post('/politics/laws', { kind: 'BUDGET', title: 'Aşırı bütçe', allocations: { MINISTER_ECONOMY: Number(tr) + 1 } }, tok(pm))
    expect(r.body.error.code).toBe('TREASURY_INSUFFICIENT')
    await mint(treasuryId, 50_000n)
    r = await pm.client.post('/politics/laws', { kind: 'BUDGET', title: 'Sezon bütçesi', body: 'Ekonomi ve bayındırlık önceliklidir.', allocations: { MINISTER_ECONOMY: 5000, MINISTER_PUBLIC_WORKS: 8000, GOVERNOR: 1000 } }, tok(pm))
    const budgetLaw = r.body.id
    expect(r.body.effect).toContain('14.000')
    const t0 = await sys('STATE_TREASURY')
    for (const m of mps.slice(0, 4)) await m.client.post(`/politics/laws/${budgetLaw}/vote`, { choice: 'YES' }, tok(m))
    expect((await pm.client.get(`/politics/laws/${budgetLaw}`, tok(pm))).body.status).toBe('PASSED')
    expect(t0 - (await sys('STATE_TREASURY'))).toBe(14_000n)
    expect(await sys('BUDGET_MINISTER_ECONOMY')).toBe(5000n)
    expect(await sys('BUDGET_MINISTER_PUBLIC_WORKS')).toBe(8000n)

    // kamu ödemesi
    const citizen = await voter(0n)
    const c0 = await balance(citizen)
    r = await econ.client.post('/politics/budgets/MINISTER_ECONOMY/grants', { targetType: 'PLAYER', target: citizen.profile.username, amount: 1500, purpose: 'Esnaf desteği', idempotencyKey: key() }, tok(econ))
    expect(r.status).toBe(201)
    expect((await balance(citizen)) - c0).toBe(1500n)
    expect(r.body.grants[0].purpose).toBe('Esnaf desteği')
    expect((await econ.client.post('/politics/budgets/MINISTER_ECONOMY/grants', { targetType: 'PLAYER', target: econ.profile.username, amount: 10, purpose: 'Kendime destek', idempotencyKey: key() }, tok(econ))).status).toBe(403)
    expect((await econ.client.post('/politics/budgets/MINISTER_ECONOMY/grants', { targetType: 'CLUB', target: randomUUID(), amount: 10, purpose: 'Kulüp desteği', idempotencyKey: key() }, tok(econ))).body.error.code).toBe('INVALID_TARGET')
    expect((await econ.client.post('/politics/budgets/MINISTER_ECONOMY/grants', { targetType: 'PLAYER', target: citizen.profile.username, amount: 9000, purpose: 'Büyük destek', idempotencyKey: key() }, tok(econ))).body.error.code).toBe('BUDGET_INSUFFICIENT')
    expect((await citizen.client.post('/politics/budgets/MINISTER_ECONOMY/grants', { targetType: 'PLAYER', target: econ.profile.username, amount: 10, purpose: 'Yetkisiz ödeme', idempotencyKey: key() }, tok(citizen))).status).toBe(403)

    // vergi kanunu
    r = await mps[1]!.client.post('/politics/laws', { kind: 'TAX', title: 'Vergi reformu', transferTaxBps: 200, incomeTaxBps: 800 }, tok(mps[1]!))
    const taxLaw = r.body.id
    for (const m of mps.slice(0, 4)) await m.client.post(`/politics/laws/${taxLaw}/vote`, { choice: 'YES' }, tok(m))
    const pol = await prisma.taxPolicy.findUniqueOrThrow({ where: { id: 1 } })
    expect([pol.transferTaxBps, pol.incomeTaxBps]).toEqual([200, 800])
    await prisma.taxPolicy.update({ where: { id: 1 }, data: { transferTaxBps: 100, incomeTaxBps: 500 } })
    ;(S as Record<string, unknown>).econ = econ
    await ledgerOk()
  })

  it('ihale: bütçe ayrılır, bakanın şirketi giremez, en düşük teklif kazanır ve ödenir', async () => {
    const pm = (S as Record<string, unknown>).pm as Citizen
    const pw = await voter(10_000n)
    await pm.client.post('/politics/government/appoint', { office: 'MINISTER_PUBLIC_WORKS', username: pw.profile.username }, tok(pm))
    const ownCo = await pw.client.post('/companies', { name: `Bakan İnşaat ${rnd()}`, sector: 'CONSTRUCTION', capital: 1000, idempotencyKey: key() }, tok(pw))
    expect(ownCo.status).toBe(201)
    const b1 = await voter()
    const b2 = await voter()
    const co1 = (await b1.client.post('/companies', { name: `Yapı ${rnd()}`, sector: 'CONSTRUCTION', capital: 1000, idempotencyKey: key() }, tok(b1))).body
    const co2 = (await b2.client.post('/companies', { name: `İnşa ${rnd()}`, sector: 'CONSTRUCTION', capital: 1000, idempotencyKey: key() }, tok(b2))).body
    let r = await pw.client.post('/politics/tenders', { title: 'Köprü yapımı', description: 'Nehir üzerine köprü', maxPrice: 6000, hours: 24 }, tok(pw))
    expect(r.status).toBe(201)
    expect(r.body.budgets.find((x: { holder: string }) => x.holder === 'MINISTER_PUBLIC_WORKS').reserved).toBe('6000')
    r = await pw.client.post('/politics/tenders', { title: 'İkinci büyük ihale', maxPrice: 3000, hours: 24 }, tok(pw))
    expect(r.body.error.code).toBe('BUDGET_INSUFFICIENT')
    const tender = (await pw.client.get('/politics/government', tok(pw))).body.tenders[0]
    expect((await pw.client.post(`/politics/tenders/${tender.id}/bid`, { companyId: ownCo.body.id, price: 100 }, tok(pw))).status).toBe(403)
    expect((await b1.client.post(`/politics/tenders/${tender.id}/bid`, { companyId: co1.id, price: 7000 }, tok(b1))).body.error.code).toBe('OVER_MAX')
    expect((await b1.client.post(`/politics/tenders/${tender.id}/bid`, { companyId: co2.id, price: 1000 }, tok(b1))).status).toBe(403)
    await b1.client.post(`/politics/tenders/${tender.id}/bid`, { companyId: co1.id, price: 5000 }, tok(b1))
    await b2.client.post(`/politics/tenders/${tender.id}/bid`, { companyId: co2.id, price: 4500 }, tok(b2))
    const before = (await prisma.account.findUniqueOrThrow({ where: { companyId_kind: { companyId: co2.id, kind: 'MAIN' } } })).balance
    await prisma.tender.update({ where: { id: tender.id }, data: { closesAt: new Date(Date.now() - 1000) } })
    await government.closeDueTenders()
    const after = (await prisma.account.findUniqueOrThrow({ where: { companyId_kind: { companyId: co2.id, kind: 'MAIN' } } })).balance
    expect(after - before).toBe(4500n)
    const t = await prisma.tender.findUniqueOrThrow({ where: { id: tender.id } })
    expect([t.status, t.winnerCompanyId]).toEqual(['AWARDED', co2.id])
    expect(await sys('BUDGET_MINISTER_PUBLIC_WORKS')).toBe(3500n)
    await ledgerOk()
  })

  it('Merkez Bankası faiz politikası: yalnızca başkan; yeni kredi teklifleri sınırı aşamaz; rapor yayımlama', async () => {
    const banker = (S as Record<string, unknown>).banker as Citizen
    const pm = (S as Record<string, unknown>).pm as Citizen
    expect((await pm.client.post('/politics/central-bank/rate-cap', { maxLoanRateBps: 500 }, tok(pm))).status).toBe(403)
    let r = await banker.client.post('/politics/central-bank/rate-cap', { maxLoanRateBps: 1000 }, tok(banker))
    expect(r.body.tax.maxLoanRateBps).toBe(1000)
    const lender = await voter()
    const borrower = await voter(0n)
    r = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 500, rateBps: 1500, termDays: 5 }, tok(lender))
    expect(r.body.error.code).toBe('RATE_CAP')
    r = await lender.client.post('/loans/offers', { borrower: borrower.profile.username, principal: 500, rateBps: 1000, termDays: 5 }, tok(lender))
    expect(r.status).toBe(201)
    r = await banker.client.post('/politics/reports', { title: 'Para politikası raporu', body: 'Enflasyon düşük; azami faiz yüzde on olarak belirlendi.' }, tok(banker))
    expect(r.body.reports[0].office).toBe('CENTRAL_BANK_GOVERNOR')
    expect((await S.outsider.client.post('/politics/reports', { title: 'Sahte rapor başlığı', body: 'Makamı olmayan birinin raporu reddedilmeli.' }, tok(S.outsider))).status).toBe(403)
    await prisma.taxPolicy.update({ where: { id: 1 }, data: { maxLoanRateBps: 3000 } })
  })

  it('gensoru: hükümet başkanı düşerse bakanlar da düşer; süre dolan oylama reddedilir; geri çekme ve gündemden çıkarma', async () => {
    const mps = (S as Record<string, unknown>).mps as Citizen[]
    const speaker = (S as Record<string, unknown>).speaker as Citizen
    let r = await mps[2]!.client.post('/politics/laws', { kind: 'CENSURE', title: 'Hükümete gensoru', body: 'Hükümet bütçeyi kötü yönetti, güvenimizi kaybetti.', office: 'PRIME_MINISTER' }, tok(mps[2]!))
    const censure = r.body.id
    expect(r.body.effect).toContain('bütün bakanlar')
    for (const m of mps.slice(1, 5)) await m.client.post(`/politics/laws/${censure}/vote`, { choice: 'YES' }, tok(m))
    expect(await prisma.officeTerm.count({ where: { office: { in: ['PRIME_MINISTER', 'MINISTER_ECONOMY', 'MINISTER_PUBLIC_WORKS'] }, endedAt: null } })).toBe(0)
    const fell = await prisma.officeTerm.findMany({ where: { office: { in: ['MINISTER_ECONOMY', 'MINISTER_PUBLIC_WORKS'] }, endReason: 'CABINET_FELL' } })
    expect(fell.length).toBeGreaterThanOrEqual(2)
    // eski bakan artık ödeme yapamaz
    const econ = (S as Record<string, unknown>).econ as Citizen
    expect((await econ.client.post('/politics/budgets/MINISTER_ECONOMY/grants', { targetType: 'PLAYER', target: mps[0]!.profile.username, amount: 10, purpose: 'Görev sonrası', idempotencyKey: key() }, tok(econ))).status).toBe(403)

    // süre dolumu: 2 kabul / 6 sandalye → ret
    r = await mps[0]!.client.post('/politics/laws', { kind: 'GENERAL', title: 'Liman kanunu', body: 'Liman bölgesinde gece ticareti serbesttir ve vergiden muaftır.' }, tok(mps[0]!))
    const general = r.body.id
    await mps[0]!.client.post(`/politics/laws/${general}/vote`, { choice: 'YES' }, tok(mps[0]!))
    await mps[1]!.client.post(`/politics/laws/${general}/vote`, { choice: 'YES' }, tok(mps[1]!))
    await prisma.law.update({ where: { id: general }, data: { votingEndsAt: new Date(Date.now() - 1000) } })
    expect(await parliament.resolveDue()).toBeGreaterThanOrEqual(1)
    expect((await prisma.law.findUniqueOrThrow({ where: { id: general } })).status).toBe('REJECTED')

    // geri çekme ve gündemden çıkarma
    r = await mps[3]!.client.post('/politics/laws', { kind: 'GENERAL', title: 'Geri çekilecek teklif', body: 'Bu teklif oy verilmeden geri çekilecek, deneme amaçlıdır.' }, tok(mps[3]!))
    r = await mps[3]!.client.post(`/politics/laws/${r.body.id}/withdraw`, {}, tok(mps[3]!))
    expect(r.body.status).toBe('WITHDRAWN')
    r = await mps[4]!.client.post('/politics/laws', { kind: 'GENERAL', title: 'Gündem dışı teklif', body: 'Meclis başkanının gündemden çıkaracağı bir deneme teklifi.' }, tok(mps[4]!))
    const spam = r.body.id
    expect((await mps[0]!.client.post(`/politics/laws/${spam}/remove`, { reason: 'Gündemle ilgisiz' }, tok(mps[0]!))).status).toBe(403)
    r = await speaker.client.post(`/politics/laws/${spam}/remove`, { reason: 'Gündemle ilgisiz' }, tok(speaker))
    expect(r.body.status).toBe('VOID')
    expect(r.body.statusNote).toContain('Gündemle ilgisiz')
    // milletvekili başına açık teklif sınırı
    await mps[5]!.client.post('/politics/laws', { kind: 'GENERAL', title: 'Birinci teklif', body: 'Birinci deneme teklifinin gerekçe metni burada.' }, tok(mps[5]!))
    await mps[5]!.client.post('/politics/laws', { kind: 'GENERAL', title: 'İkinci teklif', body: 'İkinci deneme teklifinin gerekçe metni burada.' }, tok(mps[5]!))
    r = await mps[5]!.client.post('/politics/laws', { kind: 'GENERAL', title: 'Üçüncü teklif', body: 'Üçüncü deneme teklifinin gerekçe metni burada.' }, tok(mps[5]!))
    expect(r.body.error.code).toBe('TOO_MANY_OPEN')
  })

  it('istifa, profil (parti ve makam geçmişi), siyaset özeti; yeni meclis seçilince eski meclis ve açık oylamalar düşer', async () => {
    const speaker = (S as Record<string, unknown>).speaker as Citizen
    let r = await speaker.client.post('/politics/offices/SPEAKER/resign', {}, tok(speaker))
    expect(r.body.offices.find((o: { office: string }) => o.office === 'SPEAKER').holder).toBe(null)
    const prof = await S.outsider.client.get(`/players/${speaker.profile.id}`, tok(S.outsider))
    expect(prof.body.party).not.toBe(null)
    expect(prof.body.offices.map((o: { office: string }) => o.office)).toEqual(expect.arrayContaining(['MP', 'SPEAKER']))
    const home = await S.outsider.client.get('/politics', tok(S.outsider))
    expect(home.body.elections).toHaveLength(3)
    expect(home.body.parliament.filled).toBe(6)
    const pr = await S.outsider.client.get('/politics/parliament', tok(S.outsider))
    expect(pr.body.seats).toHaveLength(PARLIAMENT_SEATS)
    expect(pr.body.seats.filter((s: { holder: unknown }) => !s.holder)).toHaveLength(PARLIAMENT_SEATS - 6)

    // yeni meclis seçimi: kimse aday değil → meclis boşalır, açık teklifler düşer
    const e2 = await freshElection('PARLIAMENT')
    await run(e2.id)
    expect(await prisma.officeTerm.count({ where: { office: 'MP', endedAt: null } })).toBe(0)
    expect(await prisma.law.count({ where: { status: 'VOTING' } })).toBe(0)
    r = await S.outsider.client.get(`/politics/elections/${e2.id}`, tok(S.outsider))
    expect(r.body.vacantSeats).toBe(PARLIAMENT_SEATS)
    await ledgerOk()
  })
})
