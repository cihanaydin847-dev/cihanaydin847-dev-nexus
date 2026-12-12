import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contractCapacity, dailyCapacity, distributeProRata, foundCompanySchema, proposalSchema, sharePercent, tradeContractSchema } from './index.js'

test('kâr payı dağıtımı: toplam tam tutar, kalan en büyük ortağa', () => {
  const out = distributeProRata(1001n, [
    { id: 'a', shares: 333 },
    { id: 'b', shares: 334 },
    { id: 'c', shares: 333 },
  ])
  assert.equal(out.reduce((s, o) => s + o.amount, 0n), 1001n)
  assert.equal(out.find((o) => o.id === 'b')!.amount, 334n + 1n)
  assert.deepEqual(distributeProRata(5n, [{ id: 'a', shares: 1 }, { id: 'b', shares: 999 }]), [{ id: 'b', amount: 5n }])
  assert.deepEqual(distributeProRata(0n, [{ id: 'a', shares: 1 }]), [])
})

test('hisse yüzdesi ve kapasite', () => {
  assert.equal(sharePercent(255, 1000), '%25,5')
  assert.equal(sharePercent(1000, 1000), '%100')
  assert.equal(dailyCapacity(0), 3)
  assert.equal(dailyCapacity(2), 23)
  assert.equal(contractCapacity(0), 1)
  assert.equal(contractCapacity(50), 20)
})

test('şema doğrulamaları', () => {
  assert.equal(foundCompanySchema.safeParse({ name: 'Ab', sector: 'TRADE', capital: 1000, idempotencyKey: 'abcdefgh1' }).success, false)
  assert.equal(foundCompanySchema.safeParse({ name: 'Doğu Ticaret A.Ş.', sector: 'TRADE', capital: 999, idempotencyKey: 'abcdefgh1' }).success, false)
  assert.equal(foundCompanySchema.safeParse({ name: '  Doğu   Ticaret ', sector: 'TRADE', capital: 1000, idempotencyKey: 'abcdefgh1' }).data?.name, 'Doğu Ticaret')
  assert.equal(proposalSchema.safeParse({ kind: 'DIVIDEND' }).success, false)
  assert.equal(proposalSchema.safeParse({ kind: 'APPOINT_CEO', ceoUsername: 'Bey_one' }).success, true)
  const tc = { counterpartyType: 'COMPANY', counterparty: 'Doğu', proposerRole: 'PAYER', category: 'SUPPLY', title: 'Kereste', amountPerInstallment: 100, installments: 31 }
  assert.equal(tradeContractSchema.safeParse(tc).success, false)
  assert.equal(tradeContractSchema.safeParse({ ...tc, installments: 3 }).success, true)
})
