import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DYNASTY_ROLES,
  DYNASTY_ROLE_INFO,
  DYNASTY_ROLE_PERMISSIONS,
  DYNASTY_PERMISSIONS,
  dynastyCan,
  outranks,
  foundDynastySchema,
  inviteSchema,
  depositSchema,
  assignRoleSchema,
} from './index.js'

test('yetki tablosu: reis her yetkiye sahip, üye hiçbirine', () => {
  for (const p of DYNASTY_PERMISSIONS) assert.ok(dynastyCan('HEAD', p))
  assert.deepEqual([...DYNASTY_ROLE_PERMISSIONS.MEMBER], [])
  assert.ok(dynastyCan('ECONOMY_MINISTER', 'TREASURY_PAYOUT'))
  assert.equal(dynastyCan('MEDIA_MINISTER', 'TREASURY_PAYOUT'), false)
  assert.equal(dynastyCan('BANNER_LORD', 'KICK'), false)
})

test('rütbe: yalnızca kesin üst rütbe alt rütbeye işlem yapabilir', () => {
  assert.ok(outranks('HEAD', 'CONSUL'))
  assert.ok(outranks('CONSUL', 'ECONOMY_MINISTER'))
  assert.equal(outranks('ECONOMY_MINISTER', 'MEDIA_MINISTER'), false)
  assert.equal(outranks('CONSUL', 'CONSUL'), false)
  assert.equal(outranks('MEMBER', 'HEAD'), false)
  for (const r of DYNASTY_ROLES) assert.ok(DYNASTY_ROLE_INFO[r].max >= 1)
})

test('hanedan şeması: Türkçe ad, boşluk sadeleştirme, geçersiz karakter', () => {
  const ok = foundDynastySchema.safeParse({ name: '  Osmanoğulları   Hanedanı ', emblem: 2 })
  assert.ok(ok.success)
  assert.equal(ok.data.name, 'Osmanoğulları Hanedanı')
  assert.equal(ok.data.joinPolicy, 'APPLICATION')
  assert.equal(foundDynastySchema.safeParse({ name: 'Ab', emblem: 0 }).success, false)
  assert.equal(foundDynastySchema.safeParse({ name: 'Hanedan<script>', emblem: 0 }).success, false)
  assert.equal(foundDynastySchema.safeParse({ name: 'Hanedan 123', emblem: 0 }).success, false)
})

test('davet ve kasa şemaları: reislik davetle verilemez, kesirli/negatif tutar reddedilir', () => {
  assert.equal(inviteSchema.safeParse({ username: 'ali_bey', role: 'HEAD' }).success, false)
  assert.equal(assignRoleSchema.safeParse({ role: 'HEAD' }).success, false)
  assert.equal(inviteSchema.safeParse({ username: 'ali_bey', bonus: -5 }).success, false)
  assert.equal(depositSchema.safeParse({ amount: 10.5, idempotencyKey: 'abcdefgh12' }).success, false)
  assert.equal(depositSchema.safeParse({ amount: 0, idempotencyKey: 'abcdefgh12' }).success, false)
  assert.equal(depositSchema.safeParse({ amount: 100, idempotencyKey: 'kısa' }).success, false)
  assert.ok(depositSchema.safeParse({ amount: 100, idempotencyKey: 'abcdefgh12' }).success)
})

test('işe alım yetkisi yalnızca kasa yetkililerinde', () => {
  assert.ok(dynastyCan('HEAD', 'HIRE'))
  assert.ok(dynastyCan('CONSUL', 'HIRE'))
  assert.ok(dynastyCan('ECONOMY_MINISTER', 'HIRE'))
  assert.equal(dynastyCan('MEDIA_MINISTER', 'HIRE'), false)
  assert.equal(dynastyCan('BANNER_LORD', 'HIRE'), false)
})
