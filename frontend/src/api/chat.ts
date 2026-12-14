import { ensureChatSession } from '@/lib/user-id'
import type { Conversation } from '@/types/chat'

export type ChatFeedbackRating = 'positive' | 'negative'

type ChatApiMessage = {
  id?: string
  role: 'user' | 'assistant'
  content: string
  sources?: unknown[]
  created_at?: string
  feedback_id?: string | null
  feedback_rating?: ChatFeedbackRating | null
  feedback_rated_at?: string | null
}

type SubmitChatFeedbackPayload = {
  assistantMessageId: string
  rating: ChatFeedbackRating
}

export class ChatHistoryApiError extends Error {
  status: number

  constructor(status: number, message = 'chat history request failed') {
    super(`${message}: ${status}`)
    this.name = 'ChatHistoryApiError'
    this.status = status
  }
}

/** 대화 이름 변경·고정·삭제 실패 안내 — 목록 불러오기 실패와 다른 문장(목록은 그대로 보인다) */
export type ConversationAction = 'rename' | 'pin' | 'delete'
const ACTION_LABEL: Record<ConversationAction, string> = { rename: '대화 이름을 바꾸지', pin: '대화 고정을 바꾸지', delete: '대화를 지우지' }
export function getConversationActionErrorMessage(action: ConversationAction, error: unknown): string {
  const slow = error instanceof ChatHistoryApiError && error.status >= 500
  return `${ACTION_LABEL[action]} 못했습니다. ${slow ? '서버 응답이 지연되고 있어요. ' : ''}잠시 후 다시 시도해 주세요.`
}

export function getChatHistoryErrorMessage(error: unknown): string {
  if (error instanceof ChatHistoryApiError) {
    return error.status >= 500
      ? '대화 기록 서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.'
      : '대화 기록을 불러오지 못했습니다. 새로고침하거나 다시 시도해 주세요.'
  }
  return '대화 기록을 불러오지 못했습니다. 네트워크 상태를 확인해 주세요.'
}

async function readJson<T>(resp: Response, fallback: T): Promise<T> {
  if (!resp.ok) throw new ChatHistoryApiError(resp.status)

  const text = await resp.text()
  if (!text.trim()) return fallback

  try {
    return JSON.parse(text) as T
  } catch {
    return fallback
  }
}

export async function fetchConversations(): Promise<Conversation[]> {
  await ensureChatSession()
  const resp = await fetch('/api/conversations', { credentials: 'same-origin' })
  const data = await readJson<{ conversations?: Conversation[] }>(resp, { conversations: [] })
  return Array.isArray(data.conversations) ? data.conversations : []
}

export async function fetchMessages(conversationId: string): Promise<ChatApiMessage[]> {
  await ensureChatSession()
  const resp = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    credentials: 'same-origin',
  })
  const data = await readJson<{ messages?: ChatApiMessage[] }>(resp, { messages: [] })
  return Array.isArray(data.messages) ? data.messages : []
}

export async function submitChatFeedback({ assistantMessageId, rating }: SubmitChatFeedbackPayload): Promise<void> {
  await ensureChatSession()
  const resp = await fetch('/api/chat/feedback', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      assistant_message_id: assistantMessageId,
      rating,
    }),
  })

  if (!resp.ok) {
    throw new Error(`feedback save failed: ${resp.status}`)
  }
}

export async function updateConversation(
  conversationId: string,
  patch: { title?: string; pinned?: boolean },
): Promise<void> {
  await ensureChatSession()
  const resp = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'PATCH',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(patch),
  })
  if (!resp.ok) {
    throw new ChatHistoryApiError(resp.status, '대화 수정 실패')
  }
}

/** keepalive: 탭을 닫는 중(pagehide)에도 요청이 끝까지 가게 — 되돌리기 5초 안에 떠날 때 */
export async function deleteConversation(conversationId: string, options: { keepalive?: boolean } = {}): Promise<void> {
  await ensureChatSession()
  const resp = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    keepalive: options.keepalive === true,
  })
  if (!resp.ok) {
    throw new ChatHistoryApiError(resp.status, '대화 삭제 실패')
  }
}
