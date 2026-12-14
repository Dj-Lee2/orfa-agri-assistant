import { beforeEach, expect, it, vi } from 'vitest'
vi.mock('../src/api/chat', () => ({
  fetchConversations: vi.fn(async () => []), fetchMessages: vi.fn(), deleteConversation: vi.fn(), updateConversation: vi.fn(), getChatHistoryErrorMessage: () => '기록 조회 실패',
}))
import { fetchMessages } from '../src/api/chat'
import { useChatStore } from '../src/stores/chatStore'
beforeEach(() => {
  vi.stubGlobal('sessionStorage', { setItem: vi.fn(), getItem: vi.fn(), removeItem: vi.fn() })
  useChatStore.setState({ activeConversationId: null, messages: [], messageError: null })
  vi.mocked(fetchMessages).mockReset()
})
it('dashboard click cancelled by navigation never replaces another conversation', async () => {
  let resolve!: (messages: []) => void
  vi.mocked(fetchMessages).mockImplementation(() => new Promise(r => { resolve = r }))
  let current = true
  const pending = useChatStore.getState().loadMessages('old', { isCurrent: () => current })
  current = false
  useChatStore.setState({ activeConversationId: 'new', messages: [{ role: 'user', content: '다른 대화' }] })
  resolve([])
  await pending
  expect(useChatStore.getState().activeConversationId).toBe('new')
  expect(useChatStore.getState().messages[0].content).toBe('다른 대화')
  expect(sessionStorage.setItem).not.toHaveBeenCalled()
})
it('cancelled failure does not overwrite active page error state', async () => {
  vi.mocked(fetchMessages).mockRejectedValue(new Error('late fail'))
  await useChatStore.getState().loadMessages('old', { isCurrent: () => false })
  expect(useChatStore.getState().messageError).toBeNull()
})
it('normal history callers retain existing successful load behavior', async () => {
  vi.mocked(fetchMessages).mockResolvedValue([{ role: 'user', content: '검증 질문' }])
  await useChatStore.getState().loadMessages('existing')
  expect(useChatStore.getState().activeConversationId).toBe('existing')
  expect(sessionStorage.setItem).toHaveBeenCalledWith('orfa_active_conversation', 'existing')
})
