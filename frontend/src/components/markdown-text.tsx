import "@assistant-ui/react-markdown/styles/dot.css";

import {
  type CodeHeaderProps,
  MarkdownTextPrimitive,
  unstable_memoizeMarkdownComponents as memoizeMarkdownComponents,
  useIsMarkdownCodeBlock,
} from "@assistant-ui/react-markdown";
import remarkGfm from "remark-gfm";
import type { Options as GfmOptions } from "remark-gfm";

const gfmOptions: GfmOptions = { singleTilde: false };
import { Fragment, cloneElement, isValidElement, type CSSProperties, type FC, type ReactNode, memo, useId, useRef, useState } from "react";
import { Tooltip as TooltipPrimitive } from "@base-ui/react/tooltip";
import { CheckIcon, CopyIcon } from "lucide-react";
import { skipsCitations } from "@/lib/markdown-citations";

import { TooltipIconButton } from "@/components/tooltip-icon-button";
import { useCurrentMessageSources } from "@/lib/use-message-sources";
import { cn } from "@/lib/utils";
import { formatSourcePageRange, getSourceActionLabel, getSourceDisplayTitle, getSourceUrl } from "@/lib/source-utils";
import { useCopyFeedback } from "@/components/chat-thread/use-copy-feedback";

// .orfa-citation-tooltip(index.css)은 배지 위에 absolute로 직접 붙던 시절의 자리 잡기 값을 갖고 있다.
// 이제 자리는 Base UI 위치 잡이(Positioner)가 정하므로 그 값만 끄고 겉모양(색·글자·여백)은 그대로 쓴다.
const CITATION_TOOLTIP_PLACEMENT_RESET: CSSProperties = {
  position: "static",
  left: "auto",
  bottom: "auto",
  transform: "none",
  margin: 0,
};

/**
 * 텍스트 내 [1], [2] 등의 인용 번호를 툴팁 배지로 변환
 */
function CitationBadge({ index }: { index: number }) {
  const sources = useCurrentMessageSources();
  const source = sources.find((s) => s.index === index);
  const [show, setShow] = useState(false);
  const tooltipId = useId();
  // 손가락·펜으로 누른 뒤엔 '포인터가 떠남'(터치를 떼면 바로 생김)으로 닫지 않는다 — 탭으로 연 말풍선이 바로 사라졌다.
  const pressedByTouchRef = useRef(false);

  const kindLabel =
    source?.kind === 'note' ? '문서 자료'
    : source?.kind === 'web' ? '웹 자료'
    : source?.kind === 'data' ? '실시간 조회'
    : '문헌';
  const sourceUrl = getSourceUrl(source);
  const actionLabel = getSourceActionLabel(source);
  const sourceTitle = getSourceDisplayTitle(source);
  const pageRange = formatSourcePageRange(source);

  const handleClick = () => {
    if (!sourceUrl) {
      setShow(true);
      return;
    }
    // 새 창으로 원문을 연 뒤 돌아왔을 때 말풍선이 남아 본문을 가리지 않게 닫는다.
    setShow(false);
    window.open(sourceUrl, '_blank', 'noopener,noreferrer');
  };

  const handleOpenChange = (next: boolean, details: TooltipPrimitive.Root.ChangeEventDetails) => {
    if (!next && pressedByTouchRef.current && details.reason === 'trigger-hover') return;
    setShow(next);
  };

  const tooltipSuffix = sourceUrl ? '원문 열기' : source?.kind === 'data' ? '조회 시각 기준' : '경로 확인 필요';
  const open = show && Boolean(source);

  // 말풍선은 Base UI Tooltip: 마우스로 말풍선 위까지 옮겨도 유지, Esc로 닫힘, 모자라면 아래로 뒤집기,
  // body로 내보내(portal) 대화 영역의 overflow에 잘리지 않는다. 터치 탭은 예전처럼 — 원문이 있으면 열고, 없으면 말풍선.
  // 래퍼는 align-middle + 1px 리프트 — 배지가 글줄 아래로 처지지 않고 본문 글자 세로 중앙에 온다.
  return (
    <span className="relative -top-px inline-flex align-middle">
      <TooltipPrimitive.Root open={open} onOpenChange={handleOpenChange}>
        <TooltipPrimitive.Trigger
          closeOnClick={false}
          render={
            <button
              type="button"
              onClick={handleClick}
              onPointerDown={(event) => { pressedByTouchRef.current = event.pointerType !== 'mouse'; }}
              className="orfa-citation-badge cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--orfa-brand)] focus-visible:ring-offset-2 focus-visible:ring-offset-white"
              data-kind={source?.kind ?? 'document'}
              aria-label={actionLabel}
              aria-disabled={!sourceUrl}
              aria-describedby={open ? tooltipId : undefined}
            />
          }
        >
          <span className="sr-only">{kindLabel} 인용 </span>
          {index}
        </TooltipPrimitive.Trigger>
        {source && (
          <TooltipPrimitive.Portal>
            <TooltipPrimitive.Positioner side="top" sideOffset={7} collisionPadding={8} className="isolate z-50">
              <TooltipPrimitive.Popup
                id={tooltipId}
                role="tooltip"
                className="orfa-citation-tooltip"
                style={CITATION_TOOLTIP_PLACEMENT_RESET}
              >
                <span className="orfa-citation-tooltip-kind">{kindLabel}</span>
                <span className="orfa-citation-tooltip-title">{sourceTitle}{pageRange ? ` · ${pageRange}` : ''}</span>
                <span className="orfa-citation-tooltip-action">{tooltipSuffix}</span>
              </TooltipPrimitive.Popup>
            </TooltipPrimitive.Positioner>
          </TooltipPrimitive.Portal>
        )}
      </TooltipPrimitive.Root>
    </span>
  );
}


function renderWithCitations(children: ReactNode): ReactNode {
  if (typeof children === "string") {
    const parts = children.split(/(\[\d+\])/g);
    if (parts.length === 1) return children;
    return parts.map((part, i) => {
      const m = part.match(/^\[(\d+)\]$/);
      if (m) return <CitationBadge key={i} index={parseInt(m[1], 10)} />;
      return part;
    });
  }
  if (Array.isArray(children)) {
    return children.map((child, i) => <Fragment key={i}>{renderWithCitations(child)}</Fragment>);
  }
  if (isValidElement<{ children?: ReactNode }>(children)) {
    if (skipsCitations(children)) {
      return children;
    }
    if (children.props.children !== undefined) {
      return cloneElement(children, undefined, renderWithCitations(children.props.children));
    }
  }
  return children;
}

const MarkdownTextImpl = () => {
  return (
    <MarkdownTextPrimitive
      remarkPlugins={[[remarkGfm, gfmOptions]]}
      className="aui-md"
      components={markdownComponents}
    />
  );
};

export const MarkdownText = memo(MarkdownTextImpl);

const CodeHeader: FC<CodeHeaderProps> = ({ language, code }) => {
  const { status, message, copy } = useCopyFeedback();
  const isCopied = status === "copied";
  const onCopy = () => {
    if (!code) return;
    void copy(code);
  };

  return (
    <div className="aui-code-header-root mt-3 flex items-center justify-between rounded-t-[4px] border border-[var(--orfa-line)] border-b-0 bg-[var(--orfa-surface)] px-3 py-1.5 text-[1.0625rem]">
      <span className="aui-code-header-language font-semibold text-[var(--orfa-text-soft)] lowercase">
        {language}
      </span>
      <TooltipIconButton tooltip="복사" onClick={onCopy} aria-label="코드 복사" data-copied={isCopied ? "true" : undefined}>
        {!isCopied && <CopyIcon />}
        {isCopied && <CheckIcon />}
      </TooltipIconButton>
      {/* 복사 결과 알림 — 단추 밖에 늘 붙어 있어야 읽힌다(단추 안 글은 읽지 않는 경우가 있다). */}
      <span className="sr-only" role="status">{message}</span>
    </div>
  );
};

/** 답변 속 그림은 불러오지 않는다 — 답변에 섞인 외부 주소로 질문 내용이 새 나갈 수 있다. 대체 글만 보여 준다. */
const MarkdownImage: FC<{ alt?: string }> = ({ alt }) => {
  const label = alt?.trim();
  return label ? <span className="aui-md-img-alt">{label}</span> : null;
};

// 답변 속 제목은 한 단계씩 내린다(#→h2 …) — 화면 제목 h1은 채팅 화면이 따로 갖는다. 겉모양 클래스는 그대로.
// eslint-disable-next-line react-refresh/only-export-components
export const markdownComponents = memoizeMarkdownComponents({
  del: ({ children }) => <>{children}</>,
  h1: ({ className, ...props }) => (
    <h2
      className={cn(
        "aui-md-h1 mb-2.5 scroll-m-20 font-heading text-[1.25rem] font-semibold leading-[1.38] text-[var(--orfa-ink)] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h2: ({ className, ...props }) => (
    <h3
      className={cn(
        "aui-md-h2 mt-4 mb-2 scroll-m-20 font-heading text-[1.25rem] font-semibold leading-[1.42] text-[var(--orfa-ink)] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h3: ({ className, ...props }) => (
    <h4
      className={cn(
        "aui-md-h3 mt-3.5 mb-1.5 scroll-m-20 text-[1.125rem] font-semibold leading-[1.45] text-[var(--orfa-ink-soft)] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h4: ({ className, ...props }) => (
    <h5
      className={cn(
        "aui-md-h4 mt-3 mb-1 scroll-m-20 text-[1.0625rem] font-semibold text-[var(--orfa-ink-soft)] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h5: ({ className, ...props }) => (
    <h6
      className={cn(
        "aui-md-h5 mt-2.5 mb-1 text-[1.0625rem] font-semibold text-[var(--orfa-ink-soft)] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  h6: ({ className, ...props }) => (
    <h6
      className={cn(
        "aui-md-h6 mt-2.5 mb-1 text-[1.0625rem] font-semibold text-[var(--orfa-text-soft)] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    />
  ),
  p: ({ className, children, ...props }) => (
    <p
      className={cn(
        "aui-md-p my-3 leading-[1.68] first:mt-0 last:mb-0",
        className,
      )}
      {...props}
    >{renderWithCitations(children)}</p>
  ),
  a: ({ className, ...props }) => (
    <a
      className={cn(
        "aui-md-a font-semibold text-[var(--orfa-brand-deep)] underline decoration-[var(--orfa-brand)]/35 underline-offset-4 hover:text-[var(--orfa-brand)]",
        className,
      )}
      {...props}
    />
  ),
  blockquote: ({ className, children, ...props }) => (
    <blockquote
      className={cn(
        "aui-md-blockquote my-3 rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-[var(--orfa-surface)] px-3 py-2 text-[var(--orfa-text-soft)]",
        className,
      )}
      {...props}
    >{renderWithCitations(children)}</blockquote>
  ),
  ul: ({ className, ...props }) => (
    <ul
      className={cn(
        "aui-md-ul my-3 ml-5 list-disc marker:text-[var(--orfa-brand)] [&>li]:mt-1.5",
        className,
      )}
      {...props}
    />
  ),
  ol: ({ className, ...props }) => (
    <ol
      className={cn(
        "aui-md-ol my-3 ml-5 list-decimal marker:text-[var(--orfa-brand)] [&>li]:mt-1.5",
        className,
      )}
      {...props}
    />
  ),
  hr: ({ className, ...props }) => (
    <hr
      className={cn("aui-md-hr my-3 border-[var(--orfa-line)]", className)}
      {...props}
    />
  ),
  // 표가 답변 폭보다 넓을 때만 가로로 밀어 볼 수 있게 감싼다(키보드로도 — 초점을 받아 ←/→로 민다).
  table: ({ className, ...props }) => (
    <div
      role="region"
      tabIndex={0}
      aria-label="표"
      className="aui-md-table-scroll my-2 max-w-full overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
    >
      <table
        className={cn(
          "aui-md-table w-full border-separate border-spacing-0",
          className,
        )}
        {...props}
      />
    </div>
  ),
  th: ({ className, children, ...props }) => (
    <th
      className={cn(
        "aui-md-th bg-[var(--orfa-surface)] px-3 py-2 text-left font-semibold text-[var(--orfa-ink-soft)] first:rounded-tl-[4px] last:rounded-tr-[4px] [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    >{renderWithCitations(children)}</th>
  ),
  td: ({ className, children, ...props }) => (
    <td
      className={cn(
        "aui-md-td border-[var(--orfa-line)] border-b border-l px-3 py-2 text-left last:border-r [[align=center]]:text-center [[align=right]]:text-right",
        className,
      )}
      {...props}
    >{renderWithCitations(children)}</td>
  ),
  tr: ({ className, ...props }) => (
    <tr
      className={cn(
        "aui-md-tr m-0 border-b p-0 first:border-t [&:last-child>td:first-child]:rounded-bl-lg [&:last-child>td:last-child]:rounded-br-lg",
        className,
      )}
      {...props}
    />
  ),
  li: ({ className, children, ...props }) => (
    <li className={cn("aui-md-li leading-[1.68]", className)} {...props}>{renderWithCitations(children)}</li>
  ),
  sup: ({ className, ...props }) => (
    <sup
      className={cn("aui-md-sup [&>a]:text-[1.0625rem] [&>a]:no-underline", className)}
      {...props}
    />
  ),
  pre: ({ className, ...props }) => (
    <pre
      className={cn(
        "aui-md-pre overflow-x-auto rounded-t-none rounded-b-[4px] border border-[var(--orfa-line)] border-t-0 bg-[var(--orfa-surface)] p-3 text-[1.0625rem] leading-relaxed",
        className,
      )}
      {...props}
    />
  ),
  code: function Code({ className, ...props }) {
    const isCodeBlock = useIsMarkdownCodeBlock();
    return (
      <code
        className={cn(
          !isCodeBlock &&
            "aui-md-code-token rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-[var(--orfa-tint)] px-1.5 py-0.5 orfa-code-face text-[0.95em] text-[var(--orfa-ink-soft)]",
          className,
        )}
        {...props}
      />
    );
  },
  img: MarkdownImage,
  CodeHeader,
});
