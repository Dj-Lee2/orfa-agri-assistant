import type { CSSProperties } from 'react'

/** 가로로 밀리는 단추 줄의 가장자리 흐림 폭 — 줄 안 단추가 Tab으로 들어올 때 흐린 곳에 멈추지 않게 scroll-padding도 같은 폭(scroll-px-8) */
export const SCROLL_FADE_SIZE = '2rem'

/**
 * 가로 넘침 힌트(merged #77, guides ui-atoms/scrollability-affordance-hints): 더 밀 수 있는 쪽 끝만 글이 흐려진다.
 * useHorizontalScrollEdges(lib/use-scroll-edges)의 canScrollLeft/Right로 정하므로 넘치지 않으면 마스크가 없다.
 * 스크롤 연동 애니메이션(scroll-driven, 2026-10 Baseline) 대신 JS로 해 모든 브라우저에서 같다. 움직임 없음(즉시 바뀜).
 */
export function scrollFadeStyle(canScrollLeft: boolean, canScrollRight: boolean): CSSProperties | undefined {
  if (!canScrollLeft && !canScrollRight) return undefined
  const mask = `linear-gradient(to right, ${canScrollLeft ? 'transparent' : '#000'}, #000 ${SCROLL_FADE_SIZE}, #000 calc(100% - ${SCROLL_FADE_SIZE}), ${canScrollRight ? 'transparent' : '#000'})`
  return { maskImage: mask, WebkitMaskImage: mask }
}
