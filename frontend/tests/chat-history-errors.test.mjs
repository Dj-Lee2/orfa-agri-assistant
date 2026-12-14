import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const api = readFileSync(new URL('../src/api/chat.ts', import.meta.url), 'utf8')
const store = readFileSync(new URL('../src/stores/chatStore.ts', import.meta.url), 'utf8')
const sidebar = readFileSync(new URL('../src/components/layout/Sidebar.tsx', import.meta.url), 'utf8')

test('chat history failures surface as sidebar error state', () => {
  assert.match(api, /export class ChatHistoryApiError/)
  assert.match(api, /throw new ChatHistoryApiError\(resp\.status\)/)
  assert.doesNotMatch(api, /catch\s*\{\s*return \[\]\s*\}/)
  assert.match(store, /historyError: string \| null/)
  assert.match(store, /getChatHistoryErrorMessage\(error\)/)
  assert.match(sidebar, /historyError/)
  assert.match(sidebar, /role="alert"/)
  assert.match(sidebar, /다시 불러오기/)
  assert.match(sidebar, /onClick=\{\(\) => void loadConversations\(\)\}/)
  assert.doesNotMatch(sidebar, /window\.alert\(/)
})
