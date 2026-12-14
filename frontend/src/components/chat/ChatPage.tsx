import { useEffect, useMemo, useState } from "react";
import { AssistantRuntimeProvider, useLocalRuntime } from "@assistant-ui/react";
import type { ThreadMessageLike } from "@assistant-ui/react";
import { Thread } from "@/components/thread";
import { createChatAdapter, createChatFeedbackAdapter } from "@/lib/chat-runtime";
import { normalizeSources } from "@/lib/chat-sources";
import { readSavedConversationId, useChatStore } from "@/stores/chatStore";

function ChatRuntime({
  conversationId,
  initialMessages,
}: {
  conversationId: string | null;
  initialMessages: ThreadMessageLike[];
}) {
  const loadConversations = useChatStore((s) => s.loadConversations);
  const setActiveConversationId = useChatStore((s) => s.setActiveConversationId);

  const adapterRefs = useMemo(
    () => ({
      conversationId,
      onConversationCreated: (id: string) => {
        if (id) setActiveConversationId(id);
        void loadConversations();
      },
    }),
    [conversationId, loadConversations, setActiveConversationId],
  );

  const adapter = useMemo(
    () => createChatAdapter(adapterRefs),
    [adapterRefs],
  );
  const feedbackAdapter = useMemo(() => createChatFeedbackAdapter(), []);

  const runtime = useLocalRuntime(adapter, {
    initialMessages,
    adapters: {
      speech: undefined,
      attachments: undefined,
      feedback: feedbackAdapter,
    },
  });

  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <Thread />
    </AssistantRuntimeProvider>
  );
}

export default function ChatPage() {
  const activeConversationId = useChatStore((s) => s.activeConversationId);
  const messages = useChatStore((s) => s.messages);
  const newChatCounter = useChatStore((s) => s.newChatCounter);
  const restoreSession = useChatStore((s) => s.restoreSession);
  // 새로고침 때 열려 있던 대화를 다시 불러오는 동안은 첫 화면(환영 문구·입력창)을 그리지 않는다 —
  // 예전엔 0.2~0.5초 동안 새 채팅 화면이 보였다가 대화로 바뀌었다(2026-11 형님 지적).
  const [restoring, setRestoring] = useState(
    () => !activeConversationId && messages.length === 0 && Boolean(readSavedConversationId()),
  );
  useEffect(() => {
    if (!activeConversationId && messages.length === 0) {
      void restoreSession().finally(() => setRestoring(false));
    } else {
      setRestoring(false);
    }
  }, [activeConversationId, messages.length, restoreSession]);

  const hasLoadedConversation = Boolean(activeConversationId && messages.length > 0);
  const runtimeConversationId = hasLoadedConversation ? activeConversationId : null;

  // Zustand 메시지를 assistant-ui ThreadMessageLike 형식으로 변환
  const initialMessages: ThreadMessageLike[] = useMemo(
    () => {
      const sourceMessages = hasLoadedConversation ? messages : [];
      return sourceMessages.map((message) => {
        const feedbackType = message.feedback_rating === "positive" || message.feedback_rating === "negative"
          ? message.feedback_rating
          : undefined;
        const messageSources = message.role === "assistant" ? normalizeSources(message.sources || []) : [];
        return {
          id: message.id,
          role: message.role as "user" | "assistant",
          content: [{ type: "text" as const, text: message.content }],
          createdAt: message.created_at ? new Date(message.created_at) : undefined,
          metadata: {
            submittedFeedback: feedbackType ? { type: feedbackType } : undefined,
            custom: {
              conversation_id: activeConversationId,
              message_id: message.id,
              assistant_message_id: message.role === "assistant" ? message.id : undefined,
              user_message_id: message.role === "user" ? message.id : undefined,
              feedback_id: message.feedback_id ?? undefined,
              sources: messageSources,
            },
          },
        } satisfies ThreadMessageLike;
      });
    },
    [activeConversationId, hasLoadedConversation, messages],
  );

  // 새 대화가 서버 ID를 받는 순간에는 런타임을 유지하고, 저장된 대화를 열 때만 remount한다.
  const runtimeKey = hasLoadedConversation
    ? `conversation-${activeConversationId}`
    : `new-${newChatCounter}`;

  if (restoring) {
    return (
      <section className="orfa-chat-page h-full min-h-0 bg-white dark:bg-slate-950" aria-label="오파 챗봇 대화 화면" aria-busy="true">
        <span className="sr-only" role="status">대화를 불러오는 중</span>
      </section>
    );
  }

  return (
    <section className="orfa-chat-page h-full min-h-0 bg-white dark:bg-slate-950" aria-label="오파 챗봇 대화 화면">
      <div className="orfa-chat-workbench h-full min-h-0 w-full bg-white dark:bg-slate-950">
        <ChatRuntime
          key={runtimeKey}
          conversationId={runtimeConversationId}
          initialMessages={initialMessages}
        />
      </div>
    </section>
  );
}
