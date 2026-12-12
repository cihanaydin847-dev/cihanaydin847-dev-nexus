import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createCitizenSchema, formatAkce, loginSchema, registerSchema, seasonDay, seasonPhaseForDay } from './index.js'

test('kayıt şeması: e-postayı küçük harfe çevirir, zayıf şifreyi reddeder', () => {
  const ok = registerSchema.safeParse({ email: '  Ali@Ornek.COM ', password: 'guclu1234' })
  assert.ok(ok.success)
  assert.equal(ok.data.email, 'ali@ornek.com')
  assert.equal(registerSchema.safeParse({ email: 'ali@ornek.com', password: 'sadeceharf' }).success, false)
  assert.equal(registerSchema.safeParse({ email: 'ali@ornek.com', password: '12345678' }).success, false)
  assert.equal(registerSchema.safeParse({ email: 'ali@ornek.com', password: 'a1' }).success, false)
  assert.equal(registerSchema.safeParse({ email: 'gecersiz', password: 'guclu1234' }).success, false)
})

test('giriş şeması: boş şifreyi reddeder', () => {
  assert.equal(loginSchema.safeParse({ email: 'a@b.co', password: '' }).success, false)
})

test('vatandaş şeması: Türkçe oyuncu adı kabul, geçersiz karakter ve sınırlar reddedilir', () => {
  assert.ok(createCitizenSchema.safeParse({ username: 'Şükrü_Bey', avatar: 3 }).success)
  assert.equal(createCitizenSchema.safeParse({ username: 'ab', avatar: 0 }).success, false)
  assert.equal(createCitizenSchema.safeParse({ username: 'ali veli', avatar: 0 }).success, false)
  assert.equal(createCitizenSchema.safeParse({ username: '_ali', avatar: 0 }).success, false)
  assert.equal(createCitizenSchema.safeParse({ username: 'ali', avatar: 12 }).success, false)
  assert.equal(createCitizenSchema.safeParse({ username: 'ali', avatar: 1, bio: 'x'.repeat(281) }).success, false)
})

test('sezon aşamaları 30 günü eksiksiz kapsar', () => {
  assert.equal(seasonPhaseForDay(1).id, 'kurulus')
  assert.equal(seasonPhaseForDay(7).id, 'kurulus')
  assert.equal(seasonPhaseForDay(8).id, 'yukselis')
  assert.equal(seasonPhaseForDay(15).id, 'guc')
  assert.equal(seasonPhaseForDay(21).id, 'mucadele')
  assert.equal(seasonPhaseForDay(29).id, 'mucadele')
  assert.equal(seasonPhaseForDay(30).id, 'final')
  for (let d = 1; d <= 30; d++) assert.ok(seasonPhaseForDay(d))
  const start = new Date('2026-01-01T00:00:00Z')
  assert.equal(seasonDay(start, new Date('2026-01-01T12:00:00Z')), 1)
  assert.equal(seasonDay(start, new Date('2026-01-08T00:00:00Z')), 8)
  assert.equal(seasonDay(start, new Date('2026-03-01T00:00:00Z')), 30)
})

test('akçe biçimi', () => {
  assert.equal(formatAkce('10000'), '10.000 ak')
  assert.equal(formatAkce(-1234567n), '−1.234.567 ak')
  assert.equal(formatAkce(0), '0 ak')
})
