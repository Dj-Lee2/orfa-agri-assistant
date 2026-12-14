import { useAuiState } from '@assistant-ui/react'

import { normalizeSources, type SourceItem } from '@/lib/chat-sources'
import { useChatStore } from '@/stores/chatStore'

const EMPTY_SOURCES: SourceItem[] = []

function getCustom(message: unknown) {
  const messageRecord = (message && typeof message === 'object') ? message as Record<string, unknown> : {}
  const metadata = (messageRecord.metadata && typeof messageRecord.metadata === 'object')
    ? messageRecord.metadata as Record<string, unknown>
    : {}
  return (metadata.custom && typeof metadata.custom === 'object')
    ? metadata.custom as Record<string, unknown>
    : {}
}

function getMessageId(message: unknown) {
  const messageRecord = (message && typeof message === 'object') ? message as Record<string, unknown> : {}
  const custom = getCustom(message)
  const assistantMessageId = typeof custom.assistant_message_id === 'string' ? custom.assistant_message_id : ''
  const messageIdFromCustom = typeof custom.message_id === 'string' ? custom.message_id : ''
  const runtimeMessageId = typeof messageRecord.id === 'string' ? messageRecord.id : ''
  return assistantMessageId || messageIdFromCustom || runtimeMessageId
}

export function useCurrentMessageSources() {
  const messageId = useAuiState((state) => getMessageId(state.message))
  const metadataSourcePayload = useAuiState((state) => getCustom(state.message).sources)
  const mappedSources = useChatStore((state) => messageId ? state.sourcesByMessageId[messageId] ?? EMPTY_SOURCES : EMPTY_SOURCES)
  const globalSources = useChatStore((state) => state.sources)
  const metadataSources = normalizeSources(metadataSourcePayload)

  if (metadataSources.length) return metadataSources
  if (mappedSources.length) return mappedSources
  if (!messageId) return globalSources
  return EMPTY_SOURCES
}
