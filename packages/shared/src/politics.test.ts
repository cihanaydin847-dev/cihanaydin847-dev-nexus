import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ELECTION_CALENDAR,
  ballotSchema,
  dhondt,
  electionPhase,
  electionSchedule,
  foundPartySchema,
  lawOutcome,
  lawSchema,
  parseChatKey,
} from './index.js'

test('seçim takvimi sezon günlerine bağlı ve evreler sırayla ilerler', () => {
  const start = new Date('2026-12-01T00:00:00Z')
  const s = electionSchedule(start)
  assert.equal(s.candidacyOpensAt.toISOString(), new Date(start.getTime() + (ELECTION_CALENDAR.candidacyFromDay - 1) * 86_400_000).toISOString())
  const e = { ...s, countedAt: null }
  assert.equal(electionPhase(e, new Date(s.candidacyOpensAt.getTime() - 1)), 'SCHEDULED')
  assert.equal(electionPhase(e, s.candidacyOpensAt), 'CANDIDACY')
  assert.equal(electionPhase(e, s.votingOpensAt), 'VOTING')
  assert.equal(electionPhase(e, s.votingClosesAt), 'COUNTING')
  assert.equal(electionPhase({ ...e, countedAt: new Date() }), 'COUNTED')
})

test('D’Hondt: klasik dağılım, eşit bölümde çok oy alan, sandalyeden az aday', () => {
  const r = dhondt([{ id: 'A', votes: 100, cap: 9 }, { id: 'B', votes: 80, cap: 9 }, { id: 'C', votes: 30, cap: 9 }], 8)
  assert.deepEqual([r.get('A'), r.get('B'), r.get('C')], [4, 3, 1])
  const short = dhondt([{ id: 'A', votes: 10, cap: 2 }], 5)
  assert.equal(short.get('A'), 2)
})

test('salt çoğunluk kuralı', () => {
  assert.equal(lawOutcome({ yes: 8, no: 0, abstain: 0, seats: 15, expired: false }), 'PASSED')
  assert.equal(lawOutcome({ yes: 7, no: 0, abstain: 0, seats: 15, expired: true }), 'REJECTED')
  assert.equal(lawOutcome({ yes: 0, no: 0, abstain: 0, seats: 0, expired: false }), null)
})

test('parti ve kanun şemaları', () => {
  const p = foundPartySchema.parse({ name: '  Halk   Birliği ', abbreviation: 'hbp', color: '#2E86C1', idempotencyKey: 'abcdefgh12' })
  assert.equal(p.name, 'Halk Birliği')
  assert.equal(p.abbreviation, 'HBP')
  assert.equal(foundPartySchema.safeParse({ name: 'Parti', abbreviation: 'H1', color: '#2E86C1', idempotencyKey: 'abcdefgh12' }).success, false)
  assert.equal(lawSchema.safeParse({ kind: 'TAX', title: 'Vergi kanunu', transferTaxBps: 5000, incomeTaxBps: 100 }).success, false)
  assert.equal(lawSchema.safeParse({ kind: 'BUDGET', title: 'Boş bütçe', allocations: {} }).success, false)
  assert.equal(lawSchema.safeParse({ kind: 'CENSURE', title: 'Gensoru teklifi', body: 'kısa', office: 'PRIME_MINISTER' }).success, false)
  assert.equal(lawSchema.safeParse({ kind: 'CENSURE', title: 'Gensoru teklifi', body: 'Yeterince uzun bir gensoru gerekçesi metni.', office: 'GOVERNOR' }).success, false)
  assert.equal(ballotSchema.safeParse({}).success, false)
  assert.equal(ballotSchema.safeParse({ partyId: '0193b3c0-0000-7000-8000-000000000000', candidateId: '0193b3c0-0000-7000-8000-000000000001' }).success, false)
})

test('parti sohbeti kanal anahtarı', () => {
  assert.deepEqual(parseChatKey('party:0193b3c0-0000-7000-8000-000000000000'), { kind: 'PARTY', id: '0193b3c0-0000-7000-8000-000000000000' })
})
