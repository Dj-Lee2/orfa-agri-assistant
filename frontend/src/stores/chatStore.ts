import { create } from 'zustand'
import type { Conversation } from '../types/chat'
import { fetchConversations, fetchMessages, deleteConversation, updateConversation, getChatHistoryErrorMessage, getConversationActionErrorMessage } from '../api/chat'
import { normalizeSources, type SourceItem } from '@/lib/chat-sources'

export type { SourceItem } from '@/lib/chat-sources'

const ACTIVE_CONV_KEY = 'orfa_active_conversation'
// 대화 목록 사본(이 탭에서만, sessionStorage) — 새로고침하면 서버 답을 받기 전 0.1~0.5초 동안 사이드바가
// '새 채팅을 시작하면 여기에 기록됩니다'(빈 상태)를 보였다가 목록으로 바뀌었다(2026-11 형님 지적). 사본으로 바로 그리고
// 서버 답이 오면 바꾼다. 제목·고정·시각만 담고 탭을 닫으면 사라진다.
const CONVERSATIONS_CACHE_KEY = 'orfa_conversations_cache'

export function readSavedConversationId(): string | null {
  try {
    return sessionStorage.getItem(ACTIVE_CONV_KEY)
  } catch {
    return null
  }
}

function readConversationsCache(): Conversation[] | null {
  try {
    const raw = sessionStorage.getItem(CONVERSATIONS_CACHE_KEY)
    const parsed: unknown = raw ? JSON.parse(raw) : null
    return Array.isArray(parsed) ? (parsed as Conversation[]).filter((item) => item && typeof item.id === 'string') : null
  } catch {
    return null
  }
}

function writeConversationsCache(conversations: Conversation[]) {
  try {
    sessionStorage.setItem(CONVERSATIONS_CACHE_KEY, JSON.stringify(conversations.slice(0, 100)))
  } catch { /* 저장 공간을 못 쓰면 사본 없이 */ }
}

const initialConversations = readConversationsCache()

interface ChatMessage {
  id?: string
  role: 'user' | 'assistant'
  content: string
  sources?: unknown[]
  created_at?: string
  feedback_id?: string | null
  feedback_rating?: 'positive' | 'negative' | null
  feedback_rated_at?: string | null
}

export interface ToolActivityItem {
  tool: string
  label: string
  status: 'running' | 'done' | 'error'
}

interface ChatState {
  conversations: Conversation[]
  // 서버에서 목록을 한 번이라도 받았거나(또는 이 탭의 사본이 있거나) — 그 전에는 빈 상태 문구를 그리지 않는다
  historyReady: boolean
  activeConversationId: string | null
  messages: ChatMessage[]
  newChatCounter: number
  sources: SourceItem[]
  sourcesByMessageId: Record<string, SourceItem[]>
  // 실시간 조회(function calling) 진행 상태 — SSE tool_status 이벤트가 채운다.
  toolActivity: ToolActivityItem[]
  historyError: string | null
  // 이름 변경·고정·삭제 실패 — 목록 불러오기 실패(historyError)와 달리 목록은 그대로 두고 한 줄만 띄운다
  actionError: string | null
  clearActionError: () => void
  messageError: string | null

  setActiveConversationId: (id: string) => void
  setSources: (sources: unknown[], messageId?: string) => void
  upsertToolActivity: (item: ToolActivityItem) => void
  clearToolActivity: () => void
  loadConversations: () => Promise<void>
  loadMessages: (conversationId: string, options?: { isCurrent: () => boolean }) => Promise<void>
  restoreSession: () => Promise<void>
  newConversation: () => void
  /** 서버에서 지운다. 사이드바는 5초 되돌리기 뒤에 부른다(Sidebar useUndoableRemoval). keepalive는 탭을 닫는 중일 때 */
  removeConversation: (conversationId: string, options?: { keepalive?: boolean }) => Promise<void>
  patchConversation: (conversationId: string, patch: { title?: string; pinned?: boolean }) => Promise<void>
}

function buildSourcesByMessageId(messages: ChatMessage[]) {
  return messages.reduce<Record<string, SourceItem[]>>((acc, message) => {
    if (message.role !== 'assistant' || !message.id || !message.sources?.length) return acc
    const sources = normalizeSources(message.sources)
    if (sources.length) acc[message.id] = sources
    return acc
  }, {})
}

export const useChatStore = create<ChatState>((set, get) => ({
  conversations: initialConversations ?? [],
  historyReady: initialConversations !== null,
  activeConversationId: null,
  messages: [],
  newChatCounter: 0,
  sources: [],
  sourcesByMessageId: {},
  toolActivity: [],
  historyError: null,
  actionError: null,
  clearActionError: () => set({ actionError: null }),
  messageError: null,

  setActiveConversationId: (id: string) => {
    sessionStorage.setItem(ACTIVE_CONV_KEY, id)
    set({ activeConversationId: id })
  },

  upsertToolActivity: (item: ToolActivityItem) => {
    set((state) => {
      const existingIndex = state.toolActivity.findIndex(
        (activity) => activity.tool === item.tool && activity.label === item.label,
      )
      if (existingIndex < 0) return { toolActivity: [...state.toolActivity, item] }
      const next = [...state.toolActivity]
      next[existingIndex] = item
      return { toolActivity: next }
    })
  },

  clearToolActivity: () => {
    set((state) => (state.toolActivity.length ? { toolActivity: [] } : {}))
  },

  setSources: (rawSources, messageId) => {
    const sources = normalizeSources(rawSources)
    if (!messageId) {
      set({ sources })
      return
    }
    set((state) => ({
      sources,
      sourcesByMessageId: {
        ...state.sourcesByMessageId,
        [messageId]: sources,
      },
    }))
  },

  loadConversations: async () => {
    set({ historyError: null })
    try {
      const conversations = await fetchConversations()
      writeConversationsCache(conversations)
      set({ conversations, historyReady: true, historyError: null })
    } catch (error) {
      set({ historyError: getChatHistoryErrorMessage(error) })
    }
  },

  loadMessages: async (conversationId: string, options) => {
    set({ messageError: null })
    try {
      const messages = await fetchMessages(conversationId)
      if (options && !options.isCurrent()) return
      const sourcesByMessageId = buildSourcesByMessageId(messages)
      const lastAssistant = [...messages].reverse().find(
        (message) => message.role === 'assistant' && message.id && sourcesByMessageId[message.id]?.length,
      )
      const sources = lastAssistant?.id ? sourcesByMessageId[lastAssistant.id] ?? [] : []
      sessionStorage.setItem(ACTIVE_CONV_KEY, conversationId)
      set({ activeConversationId: conversationId, messages, sources, sourcesByMessageId, messageError: null })
    } catch (error) {
      if (!options || options.isCurrent()) set({ messageError: getChatHistoryErrorMessage(error) })
    }
  },

  restoreSession: async () => {
    const savedId = sessionStorage.getItem(ACTIVE_CONV_KEY)
    if (savedId) {
      await get().loadMessages(savedId)
    }
  },

  newConversation: () => {
    sessionStorage.removeItem(ACTIVE_CONV_KEY)
    set((state) => ({
      activeConversationId: null,
      messages: [],
      sources: [],
      sourcesByMessageId: {},
      historyError: null,
      messageError: null,
      newChatCounter: state.newChatCounter + 1,
    }))
  },

  patchConversation: async (conversationId: string, patch: { title?: string; pinned?: boolean }) => {
    set({ actionError: null })
    try {
      await updateConversation(conversationId, patch)
      set((state) => ({
        conversations: state.conversations
          .map((conversation) =>
            conversation.id === conversationId ? { ...conversation, ...patch } : conversation,
          )
          // 고정 우선, 이후 최근 갱신순 — 서버 목록 정렬과 동일 규칙.
          .sort((a, b) => {
            const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
            if (pinDiff !== 0) return pinDiff
            return (b.updated_at || '').localeCompare(a.updated_at || '')
          }),
      }))
    } catch (error) {
      set({ actionError: getConversationActionErrorMessage(patch.title !== undefined ? 'rename' : 'pin', error) })
      throw error
    }
  },

  removeConversation: async (conversationId: string, options) => {
    set({ actionError: null })
    try {
      await deleteConversation(conversationId, options)
    } catch (error) {
      set({ actionError: getConversationActionErrorMessage('delete', error) })
      return
    }
    const { activeConversationId } = get()
    if (activeConversationId === conversationId) {
      sessionStorage.removeItem(ACTIVE_CONV_KEY)
      set({ activeConversationId: null, messages: [], sources: [], sourcesByMessageId: {}, messageError: null })
    }
    await get().loadConversations()
  },
}))
