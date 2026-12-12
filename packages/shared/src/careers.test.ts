import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OCCUPATIONS, OCCUPATION_INFO, createListingSchema, promoteSchema, reviewSchema, SALARY_MAX } from './index.js'

test('12 meslek tanımlı ve hepsinin Türkçe adı var', () => {
  assert.equal(OCCUPATIONS.length, 12)
  for (const o of OCCUPATIONS) assert.ok(OCCUPATION_INFO[o].name.length > 2)
})

test('ilan şeması: maaş sınırları, hanedan ilanında hanedan zorunlu, süresiz sözleşme varsayılan', () => {
  const base = { employerType: 'PLAYER', occupation: 'LAWYER', title: 'Avukat', dailySalary: 500, openings: 1 }
  const ok = createListingSchema.safeParse(base)
  assert.ok(ok.success)
  assert.equal(ok.data.durationDays, null)
  assert.equal(createListingSchema.safeParse({ ...base, dailySalary: SALARY_MAX + 1 }).success, false)
  assert.equal(createListingSchema.safeParse({ ...base, dailySalary: 0 }).success, false)
  assert.equal(createListingSchema.safeParse({ ...base, dailySalary: 10.5 }).success, false)
  assert.equal(createListingSchema.safeParse({ ...base, employerType: 'DYNASTY' }).success, false)
  assert.equal(createListingSchema.safeParse({ ...base, occupation: 'WIZARD' }).success, false)
  assert.equal(createListingSchema.safeParse({ ...base, openings: 0 }).success, false)
})

test('terfi ve değerlendirme şemaları', () => {
  assert.equal(promoteSchema.safeParse({}).success, false)
  assert.ok(promoteSchema.safeParse({ title: 'Kıdemli Avukat' }).success)
  assert.equal(reviewSchema.safeParse({ rating: 6 }).success, false)
  assert.ok(reviewSchema.safeParse({ rating: 4 }).success)
})
