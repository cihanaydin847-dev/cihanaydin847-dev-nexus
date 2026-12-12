import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseChatKey, sendMessageSchema } from './index.js'

const id = '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b'

test('sohbet kanal anahtarı ayrıştırma', () => {
  assert.deepEqual(parseChatKey('global'), { kind: 'GLOBAL', id: null })
  assert.deepEqual(parseChatKey(`dynasty:${id}`), { kind: 'DYNASTY', id })
  assert.deepEqual(parseChatKey(`company:${id}`), { kind: 'COMPANY', id })
  assert.deepEqual(parseChatKey(`dm:${id}`), { kind: 'DIRECT', id })
  assert.equal(parseChatKey('party:x'), null)
  assert.equal(parseChatKey(`dm:${id}x`), null)
  assert.equal(parseChatKey('global '), null)
})

test('mesaj şeması: boşluk kırpılır, boş ve uzun mesaj reddedilir', () => {
  assert.equal(sendMessageSchema.parse({ body: '  selam  ', clientId: 'abcdefgh' }).body, 'selam')
  assert.equal(sendMessageSchema.safeParse({ body: '   ', clientId: 'abcdefgh' }).success, false)
  assert.equal(sendMessageSchema.safeParse({ body: 'x'.repeat(501), clientId: 'abcdefgh' }).success, false)
  assert.equal(sendMessageSchema.safeParse({ body: 'a', clientId: 'kısa' }).success, false)
})
