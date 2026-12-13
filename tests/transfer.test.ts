import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTransfer, openTransfer } from '../src/transfer'

test('引き継ぎは設定5項目だけを暗号化し、改変と期限切れを拒否する', async t => {
  const settings = { email: 'owner@example.invalid', book: 'fictional-book-001', client: '123456-fake.apps.googleusercontent.com',
    project: '123456', pickerKey: 'fixture-browser-key-001' }
  const extra = { ...settings, token: 'fixture-token', timers: ['fixture-timer'] }
  const qr = await createTransfer(extra)
  const token = qr.fragment.split('/').at(-1)!
  assert.deepEqual(await openTransfer(token, qr.code), settings)
  for (const value of Object.values(settings)) assert.ok(!qr.fragment.includes(value))
  const modified = (token[0] === 'A' ? 'B' : 'A') + token.slice(1)
  await assert.rejects(openTransfer(modified, qr.code), /無効/)
  t.mock.method(Date, 'now', () => qr.expires)
  await assert.rejects(openTransfer(token, qr.code), /有効期限/)
})
