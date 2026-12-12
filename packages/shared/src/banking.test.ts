import { test } from 'node:test'
import assert from 'node:assert/strict'
import { LOAN_MAX_RATE_BPS, formatRate, loanOfferSchema, loanRequestSchema, loanTerms, taxOf, transferSchema } from './index.js'

test('vergi aşağı yuvarlanır; 1 ak altı vergi alınmaz', () => {
  assert.equal(taxOf(1000, 100), 10n)
  assert.equal(taxOf(99, 100), 0n)
  assert.equal(taxOf(12345, 500), 617n)
  assert.equal(formatRate(150), '%1,5')
})

test('kredi koşulları: toplam = anapara + faiz; taksit yukarı yuvarlanır, toplamı karşılar', () => {
  const t = loanTerms(1000, 1000, 3)
  assert.equal(t.totalDue, 1100n)
  assert.equal(t.interest, 100n)
  assert.equal(t.installment, 367n)
  assert.ok(t.installment * 3n >= t.totalDue)
  assert.equal(loanTerms(500, 0, 1).totalDue, 500n)
})

test('transfer ve kredi şemaları sınırları uygular', () => {
  const key = 'abcdefgh12'
  assert.ok(transferSchema.safeParse({ to: 'Ahmet_Bey', amount: 10, idempotencyKey: key }).success)
  assert.equal(transferSchema.safeParse({ to: 'Ahmet_Bey', amount: 0, idempotencyKey: key }).success, false)
  assert.equal(transferSchema.safeParse({ to: 'Ahmet_Bey', amount: 1.5, idempotencyKey: key }).success, false)
  const base = { principal: 1000, rateBps: 500, termDays: 7 }
  assert.ok(loanOfferSchema.safeParse({ ...base, borrower: 'Ahmet_Bey' }).success)
  assert.equal(loanOfferSchema.safeParse(base).success, false)
  assert.equal(loanOfferSchema.safeParse({ ...base, borrower: 'Ahmet_Bey', rateBps: LOAN_MAX_RATE_BPS + 1 }).success, false)
  assert.equal(loanOfferSchema.safeParse({ ...base, borrower: 'Ahmet_Bey', termDays: 31 }).success, false)
  assert.equal(loanOfferSchema.safeParse({ ...base, borrower: 'Ahmet_Bey', principal: 50 }).success, false)
  assert.equal(loanRequestSchema.safeParse({ amount: 1000, maxRateBps: 500, termDays: 7, purpose: 'x' }).success, false)
})
