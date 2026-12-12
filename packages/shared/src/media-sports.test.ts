import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  articleSchema,
  clubStrength,
  detectPersonalData,
  forfeitScore,
  foundClubSchema,
  foundOutletSchema,
  influenceScore,
  matchPoints,
  roundPairings,
  simulateMatch,
  SPORTS,
  transferOfferSchema,
  updateOutletSchema,
} from './index.js'

test('kişisel veri tespiti: e-posta, telefon, T.C. kimlik, IBAN; oyun tutarları serbest', () => {
  assert.equal(detectPersonalData('iletişim: ali.veli@example.com'), 'e-posta adresi')
  assert.equal(detectPersonalData('Ara: 0532 123 45 67'), 'telefon numarası')
  assert.equal(detectPersonalData('+90 532-123-45-67 numarası'), 'telefon numarası')
  assert.equal(detectPersonalData('kimlik 12345678901'), 'T.C. kimlik numarası')
  assert.equal(detectPersonalData('IBAN: TR33 0006 1005 1978 6457 8413 26'), 'IBAN')
  assert.equal(detectPersonalData('Şirket 1.000.000 ak sermayeyle kuruldu, 2026 sezonunda 15 gol atıldı.'), null)
  assert.equal(detectPersonalData('Hazine 25000 ak topladı'), null)
})

test('etki puanı formülü', () => {
  assert.equal(influenceScore(50, 0, 0), 100)
  assert.equal(influenceScore(60, 3, 125), 120 + 15 + 12)
})

test('medya şemaları', () => {
  assert.equal(foundOutletSchema.safeParse({ name: 'Ab', type: 'TV', capital: 500, idempotencyKey: 'abcdefgh' }).success, false)
  assert.equal(foundOutletSchema.safeParse({ name: 'Sabah Postası', type: 'NEWSPAPER', capital: 499, idempotencyKey: 'abcdefgh' }).success, false)
  assert.equal(foundOutletSchema.safeParse({ name: 'Sabah Postası', type: 'NEWSPAPER', capital: 500, idempotencyKey: 'abcdefgh' }).success, true)
  assert.equal(updateOutletSchema.safeParse({ subscriptionPrice: 0 }).success, true)
  assert.equal(updateOutletSchema.safeParse({ subscriptionPrice: -1 }).success, false)
  assert.equal(articleSchema.safeParse({ title: 'Kısa', body: 'x'.repeat(30), category: 'AGENDA' }).success, false)
  assert.equal(articleSchema.parse({ title: 'Uzun başlık', body: 'x'.repeat(30), category: 'AGENDA' }).subscribersOnly, false)
})

test('kulüp gücü: eksik kadro gücü düşürür, sporcu yoksa 0', () => {
  assert.equal(clubStrength('FOOTBALL', [], 100, 100), 0)
  const full = clubStrength('BASKETBALL', [50, 50, 50, 50, 50], 0, 0)
  const half = clubStrength('BASKETBALL', [50, 50], 0, 0)
  assert.equal(full, 50)
  assert.equal(half, 20)
  // yedekler (en iyi N dışındakiler) sayılmaz
  assert.equal(clubStrength('MOTORSPORT', [80, 60, 10], 0, 0), 70)
  // taraftar ve prestij katkısı sınırlı
  assert.equal(clubStrength('MOTORSPORT', [50, 50], 10_000, 10_000), 70)
  assert.equal(clubStrength('MOTORSPORT', [50, 50], 4, 50), 50 + 4 + 5)
})

test('maç simülasyonu: geçerli skorlar, güçlü taraf daha sık kazanır', () => {
  let seed = 42
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31)
  for (const s of SPORTS) {
    let strongWins = 0
    for (let i = 0; i < 300; i++) {
      const r = simulateMatch(s, 20, 90, rand)
      assert.ok(r.home >= 0 && r.away >= 0)
      if (s === 'VOLLEYBALL') assert.ok(Math.max(r.home, r.away) === 3 && Math.min(r.home, r.away) <= 2)
      if (s === 'BASKETBALL') assert.notEqual(r.home, r.away)
      if (s === 'MOTORSPORT') assert.equal(r.home + r.away, 86)
      if (r.away > r.home) strongWins++
    }
    assert.ok(strongWins > 150, `${s}: güçlü taraf ${strongWins}/300`)
  }
  assert.deepEqual(forfeitScore('FOOTBALL', true), { home: 0, away: 3 })
  assert.equal(matchPoints(2, 1), 3)
  assert.equal(matchPoints(1, 1), 1)
  assert.equal(matchPoints(0, 1), 0)
})

test('lig eşleşmesi: herkes bir devrede herkesle bir kez oynar; tek sayıda bay', () => {
  for (const n of [2, 3, 4, 5, 6]) {
    const ids = Array.from({ length: n }, (_, i) => `k${i}`)
    const rounds = n % 2 ? n : n - 1
    const seen = new Set<string>()
    for (let r = 0; r < rounds; r++) {
      const pairs = roundPairings(ids, r)
      const inRound = pairs.flat()
      assert.equal(new Set(inRound).size, inRound.length, 'bir kulüp aynı hafta iki maç oynamaz')
      assert.equal(pairs.length, Math.floor(n / 2))
      for (const [a, b] of pairs) seen.add([a, b].sort().join('-'))
    }
    assert.equal(seen.size, (n * (n - 1)) / 2)
    // ikinci devrede ev/deplasman yer değiştirir
    assert.deepEqual(roundPairings(ids, rounds)[0], [...roundPairings(ids, 0)[0]!].reverse())
  }
  assert.deepEqual(roundPairings(['a'], 0), [])
})

test('spor şemaları', () => {
  assert.equal(foundClubSchema.safeParse({ name: 'Kartal SK', sport: 'FOOTBALL', budget: 499, idempotencyKey: 'abcdefgh' }).success, false)
  assert.equal(foundClubSchema.safeParse({ name: 'Kartal SK', sport: 'FOOTBALL', budget: 500, idempotencyKey: 'abcdefgh' }).success, true)
  assert.equal(transferOfferSchema.safeParse({ username: 'oyuncu', signingFee: 0, contractDays: 6 }).success, false)
  assert.equal(transferOfferSchema.parse({ username: 'oyuncu', signingFee: 0, contractDays: 7 }).transferFee, 0)
})
