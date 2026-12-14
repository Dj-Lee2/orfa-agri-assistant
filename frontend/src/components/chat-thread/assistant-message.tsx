import { MarkdownText } from "@/components/markdown-text";
import { ToolFallback } from "@/components/tool-fallback";
import { TooltipIconButton } from "@/components/tooltip-icon-button";
import {
  getSpeechPlaybackSnapshot,
  subscribeSpeechPlayback,
  toggleSpeech,
} from "@/lib/speech-playback";
import {
  ActionBarMorePrimitive,
  ActionBarPrimitive,
  AuiIf,
  ErrorPrimitive,
  MessagePrimitive,
  useAui,
  useAuiState,
} from "@assistant-ui/react";
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  Loader2Icon,
  MoreHorizontalIcon,
  RefreshCwIcon,
  SquareIcon,
  ThumbsDownIcon,
  ThumbsUpIcon,
  Volume2Icon,
} from "lucide-react";
import { useCallback, useSyncExternalStore, type FC } from "react";
import { AnswerSourcesDisclosure } from "./answer-sources";
import { BranchPicker } from "./branch-picker";
import { ToolActivityList } from "./tool-activity";
import { installToolbarFocus } from "./toolbar-focus";
import { useCopyFeedback } from "./use-copy-feedback";

const MessageError: FC = () => {
  return (
    <MessagePrimitive.Error>
      <ErrorPrimitive.Root className="aui-message-error-root mt-2 rounded-[var(--orfa-radius-control)] border border-[var(--orfa-danger-line)] bg-[var(--orfa-danger-soft)] p-3 text-[1.125rem] text-[var(--orfa-danger)]">
        <ErrorPrimitive.Message className="aui-message-error-message line-clamp-2" />
      </ErrorPrimitive.Root>
    </MessagePrimitive.Error>
  );
};

const AnswerGeneratingNotice: FC = () => (
  <div role="status" aria-live="polite">
    <p
      className="orfa-answer-generating-text my-1 text-[1.0625rem] font-medium leading-[1.5] tracking-normal text-[var(--orfa-faint)]"
      aria-label="답변을 생성 중입니다"
    >
      답변을 생성 중...
    </p>
    <ToolActivityList />
  </div>
);

export const AssistantMessage: FC = () => {
  const isLast = useAuiState((s) => s.message.isLast);
  const isRunning = useAuiState((s) => s.thread.isRunning);
  const text = useAuiState((s) => {
    const parts = s.message.content;
    return parts?.some((p: { type: string; text?: string }) => p.type === "text" && p.text);
  });
  const showLoading = isLast && isRunning && !text;

  return (
    <MessagePrimitive.Root
      className="aui-assistant-message-root fade-in slide-in-from-bottom-1 relative mx-auto w-full max-w-(--thread-message-max-width) animate-in py-5 duration-200"
      data-role="assistant"
    >
      <div className="px-2 md:px-0">
        <div className="min-w-0">
          {showLoading ? <AnswerGeneratingNotice /> : (
          <div className="aui-assistant-message-content wrap-break-word text-[1.125rem] leading-[1.68] text-[var(--orfa-text)]">
            <MessagePrimitive.Parts>
              {({ part }) => {
                if (part.type === "text") return <MarkdownText />;
                if (part.type === "tool-call")
                  return part.toolUI ?? <ToolFallback {...part} />;
                return null;
              }}
            </MessagePrimitive.Parts>
            <MessageError />
          </div>
          )}
          <div className="aui-assistant-message-footer mt-3 flex min-h-6 flex-wrap items-center gap-1">
            <BranchPicker />
            <AssistantActionBar />
            {!isRunning && <AnswerSourcesDisclosure />}
          </div>
        </div>
      </div>
    </MessagePrimitive.Root>
  );
};

// 답변 읽어주기 버튼은 공유 오디오 매니저 상태를 구독해
// 이 메시지가 재생/로딩 중일 때만 정지·스피너 아이콘으로 바뀐다.
// 스트리밍 중에는 ActionBar 자체가 hideWhenRunning으로 숨어 미완성 답변 낭독을 막는다.
const SpeakButton: FC = () => {
  const playback = useSyncExternalStore(
    subscribeSpeechPlayback,
    getSpeechPlaybackSnapshot,
    getSpeechPlaybackSnapshot,
  );
  const messageKey = useAuiState((s) => {
    const custom = s.message.metadata?.custom as Record<string, unknown> | undefined;
    const savedId = custom?.assistant_message_id;
    return typeof savedId === "string" && savedId ? savedId : s.message.id;
  });
  const text = useAuiState((s) => {
    const parts = (s.message.content ?? []) as { type: string; text?: string }[];
    return parts
      .filter((part) => part.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n");
  });

  const isActive = playback.messageKey === messageKey && playback.status !== "idle";
  const isLoading = isActive && playback.status === "loading";
  const tooltip = isActive ? "AI 합성 음성 읽기 정지" : "AI가 만든 합성 음성으로 답변 읽어주기";

  return (
    <TooltipIconButton
      tooltip={tooltip}
      type="button"
      onClick={() => void toggleSpeech(messageKey, text)}
      disabled={!text}
      aria-label={tooltip}
      aria-pressed={isActive}
      className={isActive ? "text-[var(--orfa-brand-deep)]" : undefined}
    >
      {/* 재생·로딩·대기 아이콘을 모두 DOM에 두고 교차 페이드 — 상태가 바뀔 때 툭 튀지 않는다. */}
      <span className="orfa-icon-swap size-4" aria-hidden="true">
        <span className="orfa-icon-swap-icon" data-active={isLoading}>
          <Loader2Icon className="size-4 animate-spin motion-reduce:animate-none" />
        </span>
        <span className="orfa-icon-swap-icon" data-active={isActive && !isLoading}>
          <SquareIcon className="size-4 fill-current" />
        </span>
        <span className="orfa-icon-swap-icon" data-active={!isActive}>
          <Volume2Icon className="size-4" />
        </span>
      </span>
    </TooltipIconButton>
  );
};

/* 복사 버튼: 체크 ↔ 복사 아이콘 교차 페이드(better-ui 상태 아이콘 규칙). */
const CopyIconSwap: FC<{ copied: boolean }> = ({ copied }) => (
  <span className="orfa-icon-swap size-4" aria-hidden="true">
    <span className="orfa-icon-swap-icon" data-active={copied}>
      <CheckIcon className="size-4" />
    </span>
    <span className="orfa-icon-swap-icon" data-active={!copied}>
      <CopyIcon className="size-4" />
    </span>
  </span>
);

// 답변 복사: 성공·실패를 직접 받아 알림 글(role=status)에 쓴다 — 기본 부품은 실패를 삼켰다.
const AnswerCopyButton: FC<{ copied: boolean; onCopy: (text: string) => void }> = ({ copied, onCopy }) => {
  const aui = useAui();
  const canCopy = useAuiState((s) =>
    (s.message.role !== "assistant" || s.message.status?.type !== "running") &&
    s.message.parts.some((part) => part.type === "text" && part.text.length > 0),
  );
  return (
    <TooltipIconButton
      tooltip="복사"
      aria-label="답변 복사"
      type="button"
      disabled={!canCopy}
      data-copied={copied ? "true" : undefined}
      onClick={() => {
        const text = aui.message().getCopyText();
        if (text) onCopy(text);
      }}
    >
      <CopyIconSwap copied={copied} />
    </TooltipIconButton>
  );
};

const AssistantActionBar: FC = () => {
  const feedback = useAuiState((s) => s.message.metadata.submittedFeedback?.type);
  const { status: copyStatus, message: copyMessage, copy } = useCopyFeedback();
  const toolbarRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    return installToolbarFocus(node);
  }, []);

  return (
    <>
    <ActionBarPrimitive.Root
      ref={toolbarRef}
      hideWhenRunning
      autohide="never"
      role="toolbar"
      aria-label="답변 도구"
      className="aui-assistant-action-bar-root -ml-1 flex gap-1 text-[var(--orfa-muted)]"
    >
      <SpeakButton />
      <AnswerCopyButton copied={copyStatus === "copied"} onCopy={(text) => void copy(text)} />
      <ActionBarPrimitive.Reload render={<TooltipIconButton tooltip="다시 생성" />}>
        <RefreshCwIcon />
      </ActionBarPrimitive.Reload>
      <ActionBarPrimitive.FeedbackPositive render={
        <TooltipIconButton tooltip="좋아요" aria-label="답변 좋아요" aria-pressed={feedback === "positive"} className="hover:bg-[var(--orfa-brand-soft)] hover:text-[var(--orfa-brand-deep)]" />
      }>
        <AuiIf condition={(s) => s.message.submittedFeedback?.type === "positive"}>
          <ThumbsUpIcon className="fill-[var(--orfa-brand)] text-[var(--orfa-brand)]" />
        </AuiIf>
        <AuiIf condition={(s) => s.message.submittedFeedback?.type !== "positive"}>
          <ThumbsUpIcon />
        </AuiIf>
      </ActionBarPrimitive.FeedbackPositive>
      <ActionBarPrimitive.FeedbackNegative render={
        <TooltipIconButton tooltip="싫어요" aria-label="답변 싫어요" aria-pressed={feedback === "negative"} className="hover:bg-[var(--orfa-danger-soft)] hover:text-[var(--orfa-danger)]" />
      }>
        <AuiIf condition={(s) => s.message.submittedFeedback?.type === "negative"}>
          <ThumbsDownIcon className="fill-[var(--orfa-danger)] text-[var(--orfa-danger)]" />
        </AuiIf>
        <AuiIf condition={(s) => s.message.submittedFeedback?.type !== "negative"}>
          <ThumbsDownIcon />
        </AuiIf>
      </ActionBarPrimitive.FeedbackNegative>
      <ActionBarMorePrimitive.Root>
        <ActionBarMorePrimitive.Trigger asChild>
          <TooltipIconButton tooltip="더보기" className="data-[state=open]:bg-[var(--orfa-tint)]">
            <MoreHorizontalIcon />
          </TooltipIconButton>
        </ActionBarMorePrimitive.Trigger>
        <ActionBarMorePrimitive.Content
          side="bottom" align="start"
          className="aui-action-bar-more-content z-50 min-w-32 overflow-hidden rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white p-1 text-[var(--orfa-ink-soft)] shadow-none"
        >
          <ActionBarPrimitive.ExportMarkdown render={
            <ActionBarMorePrimitive.Item className="flex cursor-pointer select-none items-center gap-2 rounded-[var(--orfa-radius-control)] px-2 py-1.5 text-[1.125rem] outline-none hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-brand-deep)]" />
          }>
            <DownloadIcon className="size-4" />마크다운 내보내기
          </ActionBarPrimitive.ExportMarkdown>
        </ActionBarMorePrimitive.Content>
      </ActionBarMorePrimitive.Root>
    </ActionBarPrimitive.Root>
    {/* 복사 결과 알림 — 막대 밖에 늘 붙여 둬야 안정적으로 읽힌다(막대는 생성 중 숨는다). */}
    <span className="sr-only" role="status">{copyMessage}</span>
    </>
  );
};
