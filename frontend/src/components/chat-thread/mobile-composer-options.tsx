import { getModelTier, setModelTier } from "@/lib/chat-runtime";
import {
  getVoiceConversationEnabled,
  setVoiceConversationEnabled,
  subscribeVoiceConversation,
  unlockAudioPlayback,
} from "@/lib/speech-playback";
import {
  HeadphonesIcon,
  SlidersHorizontalIcon,
  SparklesIcon,
} from "lucide-react";
import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FC,
} from "react";

/**
 * 모바일 컴포저의 보조 모드 묶음.
 * 고급 답변·자동 읽기는 항상 노출하면 입력 영역을 과도하게 줄이므로,
 * 44px 설정 버튼 안에 넣되 패널에서는 이름과 상태를 명확히 보여준다.
 */
export const MobileComposerOptions: FC = () => {
  const detailsRef = useRef<HTMLDetailsElement | null>(null);
  const optionId = useId();
  const advancedTitleId = `${optionId}-advanced-title`;
  const advancedDescId = `${optionId}-advanced-desc`;
  const voiceTitleId = `${optionId}-voice-title`;
  const voiceDescId = `${optionId}-voice-desc`;
  const [open, setOpen] = useState(false);
  const [advanced, setAdvanced] = useState(() => getModelTier() === "advanced");
  const voiceEnabled = useSyncExternalStore(
    subscribeVoiceConversation,
    getVoiceConversationEnabled,
    getVoiceConversationEnabled,
  );

  useEffect(() => {
    if (!open) return;

    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (detailsRef.current?.contains(event.target as Node)) return;
      if (detailsRef.current) detailsRef.current.open = false;
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !detailsRef.current) return;
      detailsRef.current.open = false;
      detailsRef.current.querySelector<HTMLElement>("summary")?.focus();
    };

    document.addEventListener("pointerdown", closeOnOutsidePointer);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsidePointer);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const toggleAdvanced = () => {
    const next = !advanced;
    setAdvanced(next);
    setModelTier(next ? "advanced" : "standard");
  };

  const toggleVoice = () => {
    const next = !voiceEnabled;
    if (next) void unlockAudioPlayback();
    setVoiceConversationEnabled(next);
  };

  const activeDescription = [
    advanced ? "고급 답변 사용 중" : null,
    voiceEnabled ? "답변 자동 읽기 사용 중" : null,
  ].filter(Boolean).join(", ") || "켜진 보조 기능 없음";

  return (
    <details
      ref={detailsRef}
      className="orfa-composer-options relative shrink-0"
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary
        className="orfa-composer-options-summary relative inline-flex list-none items-center justify-center rounded-[var(--orfa-radius-control)] text-[var(--orfa-text-soft)] outline-none transition-colors hover:bg-[var(--orfa-tint)] focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-white"
        aria-label="답변 설정"
        aria-describedby="orfa-composer-options-status"
      >
        <SlidersHorizontalIcon className="size-[19px] stroke-[2]" aria-hidden="true" />
        {(advanced || voiceEnabled) && (
          <span className="orfa-composer-options-indicator" aria-hidden="true" />
        )}
      </summary>
      <span id="orfa-composer-options-status" className="sr-only">{activeDescription}</span>

      <div
        className="orfa-composer-options-panel absolute bottom-full right-0 z-20 mb-2 overflow-hidden rounded-[4px] border border-[var(--orfa-line)] bg-white p-2 shadow-none"
        role="group"
        aria-label="답변 설정"
      >
        <p className="px-2 pb-1.5 pt-1 text-[1.0625rem] font-semibold text-[var(--orfa-muted)]">
          답변 설정
        </p>
        <button
          type="button"
          className="orfa-composer-option-item flex w-full items-center gap-3 rounded-[4px] px-2.5 py-2 text-left hover:bg-[var(--orfa-tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          data-checked={advanced}
          onClick={toggleAdvanced}
          role="switch"
          aria-checked={advanced}
          aria-labelledby={advancedTitleId}
          aria-describedby={advancedDescId}
        >
          <SparklesIcon className="orfa-composer-option-icon size-[19px] shrink-0 stroke-[2] text-[var(--orfa-text-soft)]" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span id={advancedTitleId} className="block text-[1.125rem] font-semibold text-[var(--orfa-text)]">고급 답변</span>
            <span id={advancedDescId} className="block truncate text-[1.0625rem] text-[var(--orfa-muted)]">더 넓은 자료까지 참고</span>
          </span>
          <span className="orfa-composer-option-switch" data-checked={advanced} aria-hidden="true">
            <span className="orfa-composer-option-switch-thumb" />
          </span>
        </button>
        <button
          type="button"
          className="orfa-composer-option-item flex w-full items-center gap-3 rounded-[4px] px-2.5 py-2 text-left hover:bg-[var(--orfa-tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          data-checked={voiceEnabled}
          onClick={toggleVoice}
          role="switch"
          aria-checked={voiceEnabled}
          aria-labelledby={voiceTitleId}
          aria-describedby={voiceDescId}
        >
          <HeadphonesIcon className="orfa-composer-option-icon size-[19px] shrink-0 stroke-[2] text-[var(--orfa-text-soft)]" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span id={voiceTitleId} className="block text-[1.125rem] font-semibold text-[var(--orfa-text)]">답변 자동 읽기</span>
            <span id={voiceDescId} className="block text-[1.0625rem] text-[var(--orfa-muted)]">답변이 끝나면 음성 재생</span>
          </span>
          <span className="orfa-composer-option-switch" data-checked={voiceEnabled} aria-hidden="true">
            <span className="orfa-composer-option-switch-thumb" />
          </span>
        </button>
      </div>
    </details>
  );
};
