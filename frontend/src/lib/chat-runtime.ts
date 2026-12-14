import type { ChatModelAdapter, FeedbackAdapter } from "@assistant-ui/react";
import { submitChatFeedback } from "@/api/chat";
import { chatHttpErrorMessage } from "@/lib/chat-errors";
import { normalizeSources, type SourceItem } from "@/lib/chat-sources";
import { maybeAutoSpeakAnswer } from "@/lib/speech-playback";
import { ensureChatSession } from "@/lib/user-id";
import { useChatStore } from "@/stores/chatStore";

interface ChatAdapterRefs {
  conversationId: string | null;
  onConversationCreated?: (id: string) => void;
}

// 컴포저 '고급 답변' 토글 상태 — 요청 시점에 읽어 model_tier 로 전송한다.
const MODEL_TIER_STORAGE_KEY = "orfa_model_tier";
export type ChatModelTier = "standard" | "advanced";

export function getModelTier(): ChatModelTier {
  try {
    return localStorage.getItem(MODEL_TIER_STORAGE_KEY) === "advanced" ? "advanced" : "standard";
  } catch {
    return "standard";
  }
}

export function setModelTier(tier: ChatModelTier) {
  try {
    localStorage.setItem(MODEL_TIER_STORAGE_KEY, tier);
  } catch {
    // localStorage 불가 환경(시크릿 등 일부)에서는 세션 한정 기본값 유지
  }
}

function getTextContent(content: readonly { type: string; text?: string }[]): string {
  return content
    .filter((c): c is { type: "text"; text: string } => c.type === "text" && typeof c.text === "string")
    .map((c) => c.text)
    .join("\n");
}

function getCustomString(custom: Record<string, unknown> | undefined, key: string): string | undefined {
  const value = custom?.[key];
  return typeof value === "string" && value.trim() ? value : undefined;
}

export function createChatAdapter(refs: ChatAdapterRefs): ChatModelAdapter {
  return {
    async *run({ messages, abortSignal }) {
      const lastUserMessage = [...messages].reverse().find((m) => m.role === "user");
      if (!lastUserMessage) return;

      const query = getTextContent(lastUserMessage.content);

      if (!query.trim()) return;

      useChatStore.getState().setSources([]);
      useChatStore.getState().clearToolActivity();

      await ensureChatSession();
      const response = await fetch("/api/chat", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query,
          conversation_id: refs.conversationId,
          model_tier: getModelTier(),
        }),
        signal: abortSignal,
      });

      if (!response.ok) {
        throw new Error(chatHttpErrorMessage(response.status));
      }

      if (!response.body) {
        throw new Error("응답 본문이 없습니다.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";
      let messageMetadata: Record<string, unknown> = {};
      let responseSources: SourceItem[] = [];
      let savedAssistantMessageId: string | undefined;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() || "";

        for (const line of lines) {
          if (!line.startsWith("data: ")) continue;
          const data = line.slice(6).trim();

          if (data === "[DONE]") {
            useChatStore.getState().clearToolActivity();
            // 스트리밍 완료 후 대화 목록 갱신
            if (refs.conversationId) refs.onConversationCreated?.(refs.conversationId);
            // 음성 대화 모드가 켜져 있으면 완성된 답변을 자동 낭독한다 (OFF면 no-op).
            // 메시지 키는 읽어주기 버튼과 동일하게 assistant_message_id 를 우선 사용해
            // 자동 낭독 중에도 해당 메시지 버튼이 정지 아이콘으로 표시된다.
            if (fullText) {
              maybeAutoSpeakAnswer(
                savedAssistantMessageId ?? `conversation:${refs.conversationId ?? "latest"}`,
                fullText,
              );
            }
            return;
          }

          try {
            const parsed = JSON.parse(data);
            if (parsed.type === "conversation_id") {
              refs.conversationId = parsed.content;
              messageMetadata = { ...messageMetadata, conversation_id: parsed.content };
              refs.onConversationCreated?.(parsed.content);
            } else if (parsed.type === "sources") {
              responseSources = normalizeSources(parsed.items || []);
              useChatStore.getState().setSources(responseSources);
              messageMetadata = { ...messageMetadata, sources: responseSources };
            } else if (parsed.type === "message_saved") {
              const assistantMessageId = typeof parsed.assistant_message_id === "string" ? parsed.assistant_message_id : undefined;
              savedAssistantMessageId = assistantMessageId;
              if (assistantMessageId) useChatStore.getState().setSources(responseSources, assistantMessageId);
              messageMetadata = {
                ...messageMetadata,
                conversation_id: refs.conversationId,
                assistant_message_id: assistantMessageId,
                user_message_id: parsed.user_message_id,
                feedback_id: parsed.feedback_id,
                sources: responseSources,
              };
              if (fullText) {
                yield {
                  content: [{ type: "text" as const, text: fullText }],
                  metadata: { custom: messageMetadata },
                };
              }
            } else if (parsed.type === "tool_status") {
              // 실시간 조회(function calling) 진행 상태 — 답변 토큰이 오기 전까지
              // 컴포저 위 칩으로 보여준다 (chat-thread/tool-activity.tsx).
              const status = parsed.status === "done" || parsed.status === "error" ? parsed.status : "running";
              useChatStore.getState().upsertToolActivity({
                tool: typeof parsed.tool === "string" ? parsed.tool : "tool",
                label: typeof parsed.label === "string" ? parsed.label : "실시간 조회",
                status,
              });
            } else if (parsed.type === "token") {
              if (!fullText) useChatStore.getState().clearToolActivity();
              fullText += parsed.content;
              yield {
                content: [{ type: "text" as const, text: fullText }],
                metadata: Object.keys(messageMetadata).length ? { custom: messageMetadata } : undefined,
              };
            }
          } catch (e) {
            if (!(e instanceof SyntaxError)) console.error("SSE parse error:", e);
          }
        }
      }
    },
  };
}

export function createChatFeedbackAdapter(): FeedbackAdapter {
  return {
    submit: ({ message, type }) => {
      const custom = message.metadata?.custom;
      const assistantMessageId =
        getCustomString(custom, "assistant_message_id") ||
        (typeof message.id === "string" ? message.id : undefined);

      if (!assistantMessageId) return;

      void submitChatFeedback({
        assistantMessageId,
        rating: type,
      }).catch((error) => {
        console.error("feedback save failed:", error);
      });
    },
  };
}
