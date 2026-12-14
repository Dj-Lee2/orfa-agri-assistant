import { TooltipIconButton } from "@/components/tooltip-icon-button";
import {
  cleanSourceSnippet,
  formatSourcePageRange,
  getSourceActionLabel,
  getSourceDisplayTitle,
  getSourceUrl,
} from "@/lib/source-utils";
import { useCurrentMessageSources } from "@/lib/use-message-sources";
import { useAuiState } from "@assistant-ui/react";
import {
  ExternalLinkIcon,
  FileTextIcon,
} from "lucide-react";
import { useEffect, useState, type FC } from "react";

const SOURCE_WINDOW_FEATURES = "noopener,noreferrer";

// 출처 종류 정규화 — 색상(data-kind)과 라벨의 단일 기준.
const sourceKind = (source: { kind?: string }) =>
  source.kind === "note" || source.kind === "web" || source.kind === "data" ? source.kind : "pdf";
const SOURCE_KIND_LABEL: Record<string, string> = { pdf: "문헌", web: "웹 자료", note: "문서 자료", data: "실시간 조회" };

const SourceListItem: FC<{ source: ReturnType<typeof useCurrentMessageSources>[number] }> = ({ source }) => {
  const sourceUrl = getSourceUrl(source);
  const pageRange = formatSourcePageRange(source);
  const kind = sourceKind(source);
  const title = getSourceDisplayTitle(source);

  return (
    <button
      type="button"
      disabled={!sourceUrl}
      onClick={() => sourceUrl && window.open(sourceUrl, "_blank", SOURCE_WINDOW_FEATURES)}
      aria-label={getSourceActionLabel(source)}
      data-kind={kind}
      className="orfa-sources-item group flex w-full items-center justify-between gap-3 rounded-[var(--orfa-radius-control)] px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--orfa-brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-white disabled:cursor-default disabled:opacity-60"
    >
      <span className="min-w-0">
        <span className="mb-1 flex flex-wrap items-center gap-1.5">
          <span className="orfa-source-index-badge inline-flex size-7 items-center justify-center rounded-[var(--orfa-radius-control)] text-[1.0625rem] font-semibold">
            {source.index}
          </span>
          <span className="orfa-source-kind-badge" data-kind={kind}>
            {SOURCE_KIND_LABEL[kind]}
          </span>
          {pageRange && (
            <span className="orfa-source-page-badge inline-flex h-[1.7rem] items-center rounded-[var(--orfa-radius-control)] px-2 text-[1.0625rem] font-semibold">
              {pageRange}
            </span>
          )}
        </span>
        <span className="block truncate text-[1.125rem] font-semibold tracking-normal text-[var(--orfa-ink-soft)]">
          {title}
        </span>
        {source.snippet && (
          <span className="orfa-source-snippet mt-1 block text-[1.0625rem] leading-[1.5] text-[var(--orfa-muted)]">
            {cleanSourceSnippet(source.snippet)}
          </span>
        )}
      </span>
      <span className="inline-flex shrink-0 items-center gap-1 text-[1.0625rem] font-semibold text-[var(--orfa-brand-deep)] group-disabled:text-[var(--orfa-faint)]">
        {sourceUrl ? "원문 열기" : kind === "data" ? "" : "경로 확인"}
        {sourceUrl && <ExternalLinkIcon className="size-3.5" aria-hidden="true" />}
      </span>
    </button>
  );
};

const INITIAL_VISIBLE_SOURCES = 5;

export const AnswerSourcesDisclosure: FC = () => {
  const [isOpen, setIsOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const sources = useCurrentMessageSources();
  const messageId = useAuiState((state) => {
    const message = state.message as unknown as { id?: unknown; metadata?: { custom?: Record<string, unknown> } };
    const custom = message.metadata?.custom;
    const id = custom?.assistant_message_id || custom?.message_id || message.id;
    return typeof id === "string" ? id : "runtime";
  });

  const safeMessageId = messageId.replace(/[^a-zA-Z0-9_-]/g, "-");
  const panelId = `orfa-answer-sources-panel-${safeMessageId}`;

  // 펼치면 목록 머리가 보이게 올린다 — 답변 끝에서 열면 패널이 입력창 뒤에 숨어 있었다(2026-11).
  useEffect(() => {
    if (!isOpen) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(panelId)?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
  }, [isOpen, panelId]);

  if (!sources.length) return null;

  // 답변 아래 인라인 카드 (우측 패널은 화면에 따라 잘려 롤백 — 2026-07-11 형님 피드백)
  const hasMoreSources = sources.length > INITIAL_VISIBLE_SOURCES;
  const visibleSources = showAll ? sources : sources.slice(0, INITIAL_VISIBLE_SOURCES);
  const hiddenCount = sources.length - INITIAL_VISIBLE_SOURCES;
  const listId = `orfa-answer-sources-list-${safeMessageId}`;
  const toggleLabel = isOpen
    ? `답변 출처 ${sources.length}건 닫기`
    : `답변 출처 ${sources.length}건 보기`;

  return (
    <>
      <TooltipIconButton
        tooltip="출처"
        type="button"
        className="orfa-sources-toggle"
        data-open={isOpen ? "true" : "false"}
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={toggleLabel}
        onClick={() => setIsOpen((current) => !current)}
      >
        <FileTextIcon className="orfa-sources-toggle-icon size-4" aria-hidden="true" />
        <span className="orfa-sources-toggle-label" aria-hidden="true">출처</span>
      </TooltipIconButton>

      {isOpen && (
        <aside
          id={panelId}
          className="orfa-sources-card mt-3 w-full basis-full scroll-mt-4 rounded-[var(--orfa-radius-control)] p-4"
          aria-label="답변 출처"
          aria-describedby={`${listId}-description`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="inline-flex size-8 items-center justify-center rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-[var(--orfa-surface)] text-[var(--orfa-text-soft)]">
                <FileTextIcon className="size-4" aria-hidden="true" />
              </span>
              <p className="text-[1.125rem] font-semibold tracking-normal text-[var(--orfa-ink-soft)]">출처</p>
            </div>
            <span className="orfa-source-count-badge rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line-strong)] bg-[var(--orfa-tint)] px-2.5 py-1 text-[1.0625rem] font-semibold text-[var(--orfa-text-soft)]">
              {sources.length}건
            </span>
          </div>
          <p id={`${listId}-description`} className="mt-2 text-[1.0625rem] leading-[1.5] text-[var(--orfa-muted)]">
            답변 안의 [번호]와 연결되는 자료입니다. 제목과 쪽수를 확인한 뒤 원문을 열 수 있습니다.
          </p>
          <div id={listId} className="mt-3 grid gap-2">
            {visibleSources.map((source) => (
              <SourceListItem key={`${source.index}-${source.filename || source.url}`} source={source} />
            ))}
          </div>
          {hasMoreSources && (
            <button
              type="button"
              onClick={() => setShowAll((prev) => !prev)}
              aria-expanded={showAll}
              aria-controls={listId}
              className="mt-2.5 inline-flex w-full items-center justify-center rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-[var(--orfa-surface)] px-3 py-2 text-label font-medium text-[var(--orfa-text-soft)] transition-colors hover:border-[var(--orfa-line-strong)] hover:text-[var(--orfa-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--orfa-brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-white"
            >
              {showAll ? "출처 접기" : `외 ${hiddenCount}건 더 보기`}
            </button>
          )}
        </aside>
      )}
    </>
  );
};
