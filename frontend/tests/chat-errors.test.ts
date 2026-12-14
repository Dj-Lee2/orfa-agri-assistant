import { test } from 'vitest'
import assert from 'node:assert/strict'

import { chatHttpErrorMessage } from '../src/lib/chat-errors.ts'

test('chat errors speak in categories, never raw status codes', () => {
  for (const status of [400, 401, 403, 413, 422, 429, 500, 502, 503]) {
    const message = chatHttpErrorMessage(status)
    assert.ok(!/\d{3}/.test(message), `${status} → ${message}`)
    assert.ok(message.length > 10)
  }
  assert.match(chatHttpErrorMessage(403), /새로 고친/)
  assert.match(chatHttpErrorMessage(429), /다시 생성/)
})
