import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

import { CHAT_QUERY_MAX_LENGTH } from '../src/lib/chat-contract'

const thread = readFileSync(new URL('../src/components/thread.tsx', import.meta.url), 'utf8')
const userMessage = readFileSync(new URL('../src/components/chat-thread/user-message.tsx', import.meta.url), 'utf8')

describe('chat query length contract', () => {
  test('main and edit composers share the backend limit', () => {
    expect(CHAT_QUERY_MAX_LENGTH).toBe(8_000)
    expect(thread).toContain('maxLength={CHAT_QUERY_MAX_LENGTH}')
    expect(userMessage).toContain('maxLength={CHAT_QUERY_MAX_LENGTH}')
  })
})