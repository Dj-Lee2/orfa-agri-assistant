import { ComposerAttachments } from "@/components/attachment";
import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { CHAT_QUERY_MAX_LENGTH } from "@/lib/chat-contract";
import { getModelTier, setModelTier } from "@/lib/chat-runtime";
import { useIsMobile } from "@/lib/use-mobile-breakpoint";
import {
  AuiIf,
  ComposerPrimitive,
  ThreadPrimitive,
  useAuiState,
  useComposerRuntime,
} from "@assistant-ui/react";
import {
  ArrowDownIcon,
  HeadphonesIcon,
  Loader2Icon,
  MicIcon,
  SparklesIcon,
  SquareIcon,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type FC } from "react";
import { useChatStore } from "@/stores/chatStore";
import { isImeComposingKey } from "@/lib/ime";
import {
  enableVoiceConversationFromMic,
  getVoiceConversationEnabled,
  setVoiceConversationEnabled,
  subscribeVoiceConversation,
  unlockAudioPlayback,
} from "@/lib/speech-playback";
import { AssistantMessage } from "./chat-thread/assistant-message";
import { ComposerAction } from "./chat-thread/composer-action";
import { MobileComposerOptions } from "./chat-thread/mobile-composer-options";
import { EditComposer, UserMessage } from "./chat-thread/user-message";
import {
  VOICE_MAX_RECORDING_MS,
  VOICE_RECORDER_TIMESLICE_MS,
  extractSpeechTranscript,
  getAudioFileExtension,
  getSpeechRecognitionConstructor,
  getSupportedRecordingMimeType,
  getVoiceInputErrorMessage,
  type VoiceInputState,
  type VoiceRecognitionLike,
} from "./chat-thread/voice-input-support";
import {
  MobileWelcomeHero,
  ThreadWelcome,
} from "./chat-thread/welcome";

const CHAT_COMPOSER_ANCHOR_ID = "orfa-chat-composer";

const COMPOSER_HELP_TEXT = "작물·증상·지역·면적을 적어 영농 질문을 시작하세요.";
const COMPOSER_PLACEHOLDER = "영농 질문을 입력하세요...";
const COMPOSER_MOBILE_PLACEHOLDER = "ORFA한테 물어보세요";
const CHAT_SCREEN_HEADING_FALLBACK = "ORFA 상담";

// 대화가 열리면 환영 제목(h1)이 사라지므로 화면 제목을 보이지 않게 둔다 — 제목 목록·이동용(DESIGN: sr-only h1).
const ChatScreenHeading: FC = () => {
  const title = useChatStore((s) =>
    s.activeConversationId
      ? s.conversations.find((conversation) => conversation.id === s.activeConversationId)?.title
      : undefined,
  );
  return <h1 className="sr-only">{title?.trim() || CHAT_SCREEN_HEADING_FALLBACK}</h1>;
};

// 아래에 붙은 입력창(sticky footer) 높이만큼 scroll-padding-bottom을 둔다 —
// Tab으로 지난 답변의 단추·인용 배지를 지날 때 입력창 뒤로 숨지 않게(WCAG 2.4.11).
function useFooterScrollPadding() {
  return useCallback((footer: HTMLDivElement | null) => {
    if (!footer) return;
    const viewport = footer.closest<HTMLElement>(".aui-thread-viewport");
    if (!viewport) return;
    const apply = () => viewport.style.setProperty("scroll-padding-bottom", `${footer.offsetHeight + 8}px`);
    apply();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(apply);
    observer?.observe(footer);
    return () => {
      observer?.disconnect();
      viewport.style.removeProperty("scroll-padding-bottom");
    };
  }, []);
}

export const Thread: FC = () => {
  const footerScrollPadding = useFooterScrollPadding();
  return (
    <ThreadPrimitive.Root
      className="aui-root aui-thread-root @container flex h-full flex-col"
      style={{
        // 입력창(컴포저)을 채팅 섹션(메시지 컬럼) 폭과 동일하게 맞춘다.
        // 과거: 입력창 40rem < 메시지 52rem 이라 데스크톱에서 입력창만 짧아 보였음.
        // 모바일은 어차피 100%가 더 작아 기존과 동일하게 유지된다.
        ["--thread-max-width" as string]: "min(100%, 52rem)",
        ["--thread-message-max-width" as string]: "min(100%, 52rem)",
        ["--composer-radius" as string]: "24px",
        ["--composer-padding" as string]: "8px",
      }}
    >
      <ThreadPrimitive.Viewport
        turnAnchor="top"
        className="aui-thread-viewport orfa-chat-surface relative flex flex-1 flex-col overflow-x-hidden overflow-y-auto [scrollbar-gutter:stable] scroll-smooth px-3 pt-4 md:px-5 md:pt-8"
      >
        <AuiIf condition={(s) => s.thread.isEmpty}>
          <div className="orfa-chatbot-empty mx-auto flex w-full max-w-(--thread-max-width) flex-1 flex-col items-center justify-center px-0 pb-20 pt-4 md:px-0">
            <ThreadWelcome />
            <MobileWelcomeHero />
            <div id={CHAT_COMPOSER_ANCHOR_ID} className="orfa-chatbot-composer mt-0 w-full scroll-mt-24">
              <Composer />
            </div>
          </div>
        </AuiIf>

        <AuiIf condition={(s) => !s.thread.isEmpty}>
          <ChatScreenHeading />
          <ThreadPrimitive.Messages>
            {() => <ThreadMessage />}
          </ThreadPrimitive.Messages>

          <ThreadPrimitive.ViewportFooter ref={footerScrollPadding} className="aui-thread-viewport-footer orfa-composer-footer sticky bottom-0 mx-auto mt-auto flex w-full max-w-(--thread-max-width) flex-col gap-3 overflow-visible pt-4 pb-2 md:pb-3">
            <ThreadScrollToBottom />
            <Composer />
            <p className="-mt-1.5 text-center text-[1.0625rem] leading-5 text-[var(--orfa-faint)]">
              AI 답변은 틀릴 수 있으니 꼭 확인하세요.
            </p>
          </ThreadPrimitive.ViewportFooter>
        </AuiIf>
      </ThreadPrimitive.Viewport>
    </ThreadPrimitive.Root>
  );
};

const ThreadMessage: FC = () => {
  const role = useAuiState((s) => s.message.role);
  const isEditing = useAuiState((s) => s.message.composer.isEditing);
  if (isEditing) return <EditComposer />;
  if (role === "user") return <UserMessage />;
  return <AssistantMessage />;
};

const ThreadScrollToBottom: FC = () => {
  return (
    <ThreadPrimitive.ScrollToBottom render={
      <TooltipIconButton tooltip="아래로 스크롤" variant="outline"
        className="aui-thread-scroll-to-bottom absolute -top-12 z-10 self-center rounded-[var(--orfa-radius-control)] border-[var(--orfa-line)] bg-white p-4 text-[var(--orfa-ink-soft)] shadow-none hover:bg-[var(--orfa-tint)] disabled:invisible" />
    }>
      <ArrowDownIcon />
    </ThreadPrimitive.ScrollToBottom>
  );
};

const Composer: FC = () => {
  const isMobile = useIsMobile();

  return (
    <ComposerPrimitive.Root className="aui-composer-root relative flex w-full flex-col">
      <ComposerPrimitive.AttachmentDropzone render={
        <div data-slot="composer-shell"
          className="orfa-composer-surface flex w-full flex-col rounded-(--composer-radius) border p-(--composer-padding)
            data-[dragging=true]:border-dashed data-[dragging=true]:border-[var(--orfa-line-strong)]" />
      }>
        <p id="orfa-composer-helper" className="sr-only">{COMPOSER_HELP_TEXT}</p>
        <ComposerAttachments />
        <div className="orfa-composer-main-row">
          <ComposerPrimitive.Input
            placeholder={isMobile ? COMPOSER_MOBILE_PLACEHOLDER : COMPOSER_PLACEHOLDER}
            className="aui-composer-input max-h-28 min-h-9 min-w-0 resize-none border-0 bg-transparent px-3 py-1.5 text-[1.0625rem] leading-[1.35] text-[var(--orfa-text)] outline-none placeholder:text-[var(--orfa-faint)]"
            rows={1}
            maxLength={CHAT_QUERY_MAX_LENGTH}
            aria-label="메시지 입력"
            aria-describedby="orfa-composer-helper"
            // 입력 부품은 조합 중(isComposing) Enter를 이미 무시하지만, 아이폰 Safari는 확정 Enter를 isComposing=false·keyCode 229로
            // 보내 마지막 글자가 덜 된 채 전송될 수 있다 — preventDefault하면 부품의 전송 처리(composeEventHandlers)가 건너뛴다.
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && isImeComposingKey(event)) event.preventDefault();
            }}
          />
          <div className="orfa-composer-row flex min-h-9 shrink-0 items-center justify-end gap-2">
            <div className="orfa-composer-actions flex items-center gap-2">
              {isMobile ? (
                <MobileComposerOptions />
              ) : (
                <>
                  <ModelTierToggle />
                  <VoiceConversationToggle />
                </>
              )}
              <VoiceInputButton />
              <ComposerAction />
            </div>
          </div>
        </div>
      </ComposerPrimitive.AttachmentDropzone>
    </ComposerPrimitive.Root>
  );
};

// '고급 답변' 토글: 켜면 이후 질문이 확장 답변 경로로 라우팅된다.
// 상태는 localStorage 에 보존되어 요청 시점(chat-runtime)에 model_tier 로 전송된다.
// 데스크톱에서는 '고급' 라벨을 노출하고, 모바일에서는 입력 폭을 지키기 위해
// MobileComposerOptions 패널 안에서 이름과 상태를 함께 보여준다.
const ModelTierToggle: FC = () => {
  const [advanced, setAdvanced] = useState(() => getModelTier() === "advanced");

  const toggle = () => {
    const next = !advanced;
    setAdvanced(next);
    setModelTier(next ? "advanced" : "standard");
  };

  return (
    <TooltipIconButton
      tooltip={advanced ? "고급 답변 사용 중 · 누르면 기본으로" : "고급 답변"}
      side="bottom"
      type="button"
      variant="ghost"
      size="icon"
      onClick={toggle}
      aria-pressed={advanced}
      aria-label={advanced ? "고급 답변 사용 중, 누르면 기본 답변으로 전환" : "고급 답변으로 전환"}
      className={`orfa-composer-mode-toggle h-9 min-h-9 w-auto min-w-9 gap-1 rounded-[var(--orfa-radius-control)] border-0 px-2.5 shadow-none ring-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white ${
        advanced
          ? "bg-[var(--orfa-brand)] text-white hover:bg-[var(--orfa-brand-deep)] hover:text-white"
          : "text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-text)]"
      }`}
    >
      <SparklesIcon className="size-[18px] shrink-0 stroke-[2]" aria-hidden="true" />
      <span className="text-[1.0625rem] font-semibold leading-none">고급</span>
    </TooltipIconButton>
  );
};

// 음성 대화 토글: 켜면 답변 생성 완료 시 자동으로 읽어준다 (localStorage 보존, 기본 OFF).
// 마이크로 질문하면 자동 ON — 단, 사용자가 명시적으로 끈 상태는 유지된다.
// 시각 스타일은 ModelTierToggle(고급)과 동일 계열: 활성 시 브랜드 배경.
const VoiceConversationToggle: FC = () => {
  const enabled = useSyncExternalStore(
    subscribeVoiceConversation,
    getVoiceConversationEnabled,
    getVoiceConversationEnabled,
  );

  const toggle = () => {
    const next = !enabled;
    // 켜는 탭은 사용자 제스처 — 이후 자동 낭독(autoplay)을 위해 오디오를 미리 unlock.
    if (next) void unlockAudioPlayback();
    setVoiceConversationEnabled(next);
  };

  return (
    <TooltipIconButton
      tooltip={enabled ? "음성 대화 사용 중 · 누르면 끄기" : "음성 대화 (답변을 자동으로 읽어줍니다)"}
      side="bottom"
      type="button"
      variant="ghost"
      size="icon"
      onClick={toggle}
      aria-pressed={enabled}
      aria-label={enabled ? "음성 대화 사용 중, 누르면 끄기" : "음성 대화 켜기, 답변을 자동으로 읽어줍니다"}
      className={`orfa-composer-mode-toggle size-9 min-h-9 min-w-9 rounded-[var(--orfa-radius-control)] border-0 p-0 shadow-none ring-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white ${
        enabled
          ? "bg-[var(--orfa-brand)] text-white hover:bg-[var(--orfa-brand-deep)] hover:text-white"
          : "bg-transparent text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-ink)]"
      }`}
    >
      <HeadphonesIcon className="size-[18px] shrink-0 stroke-[2]" aria-hidden="true" />
    </TooltipIconButton>
  );
};

const VoiceInputButton: FC = () => {
  const composerRuntime = useComposerRuntime({ optional: true });
  const [state, setState] = useState<VoiceInputState>("idle");
  const [statusText, setStatusText] = useState<string | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const speechRecognitionRef = useRef<VoiceRecognitionLike | null>(null);
  const speechTranscriptRef = useRef("");
  const speechErrorRef = useRef<string | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const discardRecordingRef = useRef(false);
  const recordingTimeoutRef = useRef<number | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);

  const clearRecordingTimeout = () => {
    if (recordingTimeoutRef.current === null) return;
    window.clearTimeout(recordingTimeoutRef.current);
    recordingTimeoutRef.current = null;
  };

  const stopStream = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
  };

  useEffect(() => {
    return () => {
      discardRecordingRef.current = true;
      clearRecordingTimeout();
      const recorder = recorderRef.current;
      if (recorder?.state === "recording") {
        recorder.onstop = null;
        recorder.stop();
      }
      speechRecognitionRef.current?.abort();
      speechRecognitionRef.current = null;
      stopStream();
    };
  }, []);

  // 오류·안내 말풍선("녹음된 음성이 너무 짧습니다" 등)이 다음 녹음 전까지 계속 남지 않도록
  // 마이크 영역 밖(빈 공간 포함)을 탭하면 닫는다.
  useEffect(() => {
    if (state !== "idle" || !statusText) return;
    const dismissOnOutsidePointer = (event: PointerEvent) => {
      if (wrapperRef.current?.contains(event.target as Node)) return;
      setStatusText(null);
    };
    document.addEventListener("pointerdown", dismissOnOutsidePointer);
    return () => document.removeEventListener("pointerdown", dismissOnOutsidePointer);
  }, [state, statusText]);

  async function transcribeAudio(blob: Blob) {
    if (!composerRuntime) {
      setStatusText("입력창을 찾지 못했습니다.");
      setState("idle");
      return;
    }
    if (blob.size < 512) {
      setStatusText("녹음된 음성이 너무 짧습니다.");
      setState("idle");
      return;
    }

    setState("transcribing");
    setStatusText("음성을 글자로 바꾸는 중입니다.");
    const formData = new FormData();
    const extension = getAudioFileExtension(blob.type);
    const file = new File([blob], `orfa-voice-${Date.now()}.${extension}`, {
      type: blob.type || "audio/webm",
    });
    formData.append("file", file);

    try {
      const response = await fetch("/api/audio/transcribe", {
        method: "POST",
        body: formData,
      });
      const payload = (await response.json().catch(() => ({}))) as { text?: string; detail?: string };
      if (!response.ok) {
        throw new Error(payload.detail || "음성 변환에 실패했습니다.");
      }
      const text = (payload.text || "").trim();
      if (!text) throw new Error("인식된 문장이 없습니다.");
      const currentValue = composerRuntime.getState().text.trim();
      composerRuntime.setText(currentValue ? `${currentValue}\n${text}` : text);
      // 음성으로 물으면 음성으로 답한다 — 마이크 질문 시 음성 대화 모드 자동 ON.
      enableVoiceConversationFromMic();
      setStatusText(null);
    } catch (error) {
      setStatusText(getVoiceInputErrorMessage(error));
    } finally {
      setState("idle");
    }
  }

  function startSpeechRecognitionFallback() {
    clearRecordingTimeout();
    stopStream();
    const SpeechRecognition = getSpeechRecognitionConstructor();
    if (!SpeechRecognition) return false;

    try {
      discardRecordingRef.current = false;
      speechTranscriptRef.current = "";
      speechErrorRef.current = null;

      const recognition = new SpeechRecognition();
      recognition.lang = "ko-KR";
      recognition.continuous = false;
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = extractSpeechTranscript(event);
        if (transcript) speechTranscriptRef.current = transcript;
      };
      recognition.onerror = (event) => {
        speechErrorRef.current = event.error === "not-allowed"
          ? "마이크 권한을 허용해 주세요."
          : "브라우저 음성 인식을 처리하지 못했습니다.";
        setStatusText(speechErrorRef.current);
      };
      recognition.onend = () => {
        speechRecognitionRef.current = null;
        const error = speechErrorRef.current;
        speechErrorRef.current = null;
        if (discardRecordingRef.current) {
          speechTranscriptRef.current = "";
          setState("idle");
          return;
        }
        if (error) {
          setState("idle");
          return;
        }
        const transcript = speechTranscriptRef.current.trim();
        speechTranscriptRef.current = "";
        if (!composerRuntime) {
          setStatusText("입력창을 찾지 못했습니다.");
          setState("idle");
          return;
        }
        if (!transcript) {
          setStatusText("인식된 문장이 없습니다.");
          setState("idle");
          return;
        }
        const currentValue = composerRuntime.getState().text.trim();
        composerRuntime.setText(currentValue ? `${currentValue}\n${transcript}` : transcript);
        // 브라우저 내장 인식 폴백 경로에서도 마이크 질문이면 음성 대화 모드 자동 ON.
        enableVoiceConversationFromMic();
        setStatusText(null);
        setState("idle");
      };

      speechRecognitionRef.current = recognition;
      recognition.start();
      setState("recording");
      setStatusText("듣고 있습니다. 한 번 더 누르면 입력됩니다.");
      return true;
    } catch (error) {
      speechRecognitionRef.current = null;
      setState("idle");
      setStatusText(getVoiceInputErrorMessage(error));
      return true;
    }
  }

  async function startRecording() {
    setStatusText(null);
    // 마이크 탭은 사용자 제스처 — 모바일 autoplay 정책 대비 공유 오디오를 미리 unlock
    // 해 두면 답변 자동 낭독이 제스처 밖(스트리밍 완료 시점)에서도 재생된다.
    void unlockAudioPlayback();
    if (typeof window !== "undefined" && !window.isSecureContext) {
      setStatusText("보안 연결에서만 마이크를 사용할 수 있습니다.");
      return;
    }
    if (typeof navigator === "undefined") {
      setStatusText("이 브라우저는 음성 입력을 지원하지 않습니다.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      if (startSpeechRecognitionFallback()) return;
      setStatusText("이 브라우저는 음성 입력을 지원하지 않습니다.");
      return;
    }

    try {
      discardRecordingRef.current = false;
      clearRecordingTimeout();
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const preferredMimeType = getSupportedRecordingMimeType();
      const recorder = new MediaRecorder(stream, preferredMimeType ? { mimeType: preferredMimeType } : undefined);
      recorderRef.current = recorder;

      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        clearRecordingTimeout();
        setStatusText("녹음 중 오류가 발생했습니다.");
        setState("idle");
        stopStream();
      };
      recorder.onstop = () => {
        clearRecordingTimeout();
        recorderRef.current = null;
        const mimeType = recorder.mimeType || preferredMimeType || "audio/webm";
        const blob = new Blob(chunksRef.current, { type: mimeType });
        stopStream();
        if (discardRecordingRef.current) {
          chunksRef.current = [];
          return;
        }
        void transcribeAudio(blob);
      };

      recorder.start(VOICE_RECORDER_TIMESLICE_MS);
      recordingTimeoutRef.current = window.setTimeout(() => {
        if (recorderRef.current !== recorder || recorder.state !== "recording") return;
        setState("transcribing");
        setStatusText("녹음 시간이 길어 음성을 정리하는 중입니다.");
        recorder.requestData();
        recorder.stop();
      }, VOICE_MAX_RECORDING_MS);
      setState("recording");
      setStatusText("녹음 중입니다. 한 번 더 누르면 입력됩니다.");
    } catch (error) {
      clearRecordingTimeout();
      stopStream();
      const permissionDenied = error instanceof DOMException && error.name === "NotAllowedError";
      if (!permissionDenied && startSpeechRecognitionFallback()) return;
      setState("idle");
      setStatusText(getVoiceInputErrorMessage(error));
    }
  }

  function stopRecording() {
    // 녹음 종료 탭도 제스처 — 시작 탭에서 unlock이 실패했을 때의 재시도 지점.
    void unlockAudioPlayback();
    const recognition = speechRecognitionRef.current;
    if (recognition) {
      setState("transcribing");
      setStatusText("음성을 정리하는 중입니다.");
      recognition.stop();
      return;
    }
    const recorder = recorderRef.current;
    if (!recorder || recorder.state !== "recording") return;
    clearRecordingTimeout();
    setState("transcribing");
    setStatusText("녹음을 정리하는 중입니다.");
    recorder.requestData();
    recorder.stop();
  }

  const isRecording = state === "recording";
  const isTranscribing = state === "transcribing";
  const showActiveVoicePanel = isRecording || isTranscribing;
  const tooltip = isRecording ? "녹음 중지" : isTranscribing ? "음성 변환 중" : "음성 입력";
  const voicePanelTitle = isTranscribing ? "음성을 정리하고 있습니다" : "듣고 있습니다";
  const voicePanelHint = isTranscribing ? "잠시 후 입력창에 넣습니다" : "다시 누르면 입력됩니다";

  return (
    <div ref={wrapperRef} className="orfa-composer-voice-wrapper relative flex items-center">
      {showActiveVoicePanel ? (
        <div className="orfa-voice-recording-panel" role="status" aria-live="polite" data-state={state}>
          <span className="orfa-voice-recording-orb" aria-hidden="true">
            <MicIcon className="size-3.5 stroke-[2.2]" />
          </span>
          <span className="orfa-voice-wave" aria-hidden="true">
            {[1, 2, 3, 4].map((i) => (
              <span key={i} style={{ "--sibling-index": i } as CSSProperties} />
            ))}
          </span>
          <span className="orfa-voice-recording-copy">
            <span className="orfa-voice-recording-title">{voicePanelTitle}</span>
            <span className="orfa-voice-recording-hint">{voicePanelHint}</span>
          </span>
        </div>
      ) : statusText ? (
        <span className="orfa-composer-voice-status pointer-events-none absolute bottom-full right-0 mb-2 max-w-[15rem] rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-2.5 py-1.5 text-[1.0625rem] font-medium leading-snug text-[var(--orfa-text-soft)] shadow-none" role="status">
          {statusText}
        </span>
      ) : null}
      <TooltipIconButton
        tooltip={tooltip}
        side="bottom"
        type="button"
        variant="ghost"
        size="icon"
        onClick={isRecording ? stopRecording : startRecording}
        disabled={isTranscribing}
        aria-label={tooltip}
        aria-pressed={isRecording}
        className={`orfa-composer-voice size-9 min-h-9 min-w-9 rounded-[var(--orfa-radius-control)] border-0 p-0 shadow-none ring-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white ${
          isRecording
            ? "bg-[var(--orfa-text)] text-white hover:bg-[var(--orfa-ink)]"
            : isTranscribing
              ? "bg-[var(--orfa-tint)] text-[var(--orfa-ink-soft)]"
              : "bg-transparent text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-ink)]"
        }`}
        data-state={state}
      >
        {/* 상태 아이콘은 셋 다 DOM에 두고 교차 페이드(opacity·scale 0.25·blur 4px) — 토글 시 '툭' 바뀌지 않는다. */}
        <span className="orfa-icon-swap size-[18px]" aria-hidden="true">
          <span className="orfa-icon-swap-icon" data-active={isTranscribing}>
            <Loader2Icon className="aui-composer-voice-icon size-[18px] animate-spin stroke-[2.1] motion-reduce:animate-none" />
          </span>
          <span className="orfa-icon-swap-icon" data-active={isRecording}>
            <SquareIcon className="aui-composer-voice-icon size-3 fill-current stroke-[2.3]" />
          </span>
          <span className="orfa-icon-swap-icon" data-active={!isRecording && !isTranscribing}>
            <MicIcon className="aui-composer-voice-icon size-[18px] stroke-[2]" />
          </span>
        </span>
      </TooltipIconButton>
    </div>
  );
};
