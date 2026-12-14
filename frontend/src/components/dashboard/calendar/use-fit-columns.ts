import { useLayoutEffect, useRef, useState, type RefObject } from 'react'

/**
 * 표 칸 배치 고르기 — 넓은 배치부터 그려 보고 넘치면 다음 배치로.
 * 'four': 칸마다 가장 긴 글을 한 줄로(max-content) 두고 남는 폭을 칸 사이에 똑같이 나눔(space-between).
 * 'three': 계산을 기준 아래로 쌓은 세 칸, 같은 규칙.
 * 'wrap': 그래도 넘치면 보조 문장만 줄바꿈.
 * 표 폭이나 내용이 바뀌면 다시 'four'부터 잰다(그리기 전에 끝나 깜빡임 없음).
 */
export type FitMode = 'four' | 'three' | 'wrap'
const ORDER: FitMode[] = ['four', 'three', 'wrap']

/** [바깥 상자 ref, 지금 배치] — 바깥 상자 첫 자식이 표 격자여야 한다 */
export function useFitColumns<T extends HTMLElement>(contentKey: unknown): [RefObject<T | null>, FitMode] {
  const boxRef = useRef<T | null>(null)
  const [width, setWidth] = useState(0)
  const [fit, setFit] = useState<{ key: string; mode: FitMode }>({ key: '', mode: 'four' })
  const key = `${width}|${String(contentKey)}`
  // 폭·내용이 바뀌었으면 넓은 배치부터 다시(그리는 중에 정한다 — 렌더 중 상태 맞추기)
  const mode: FitMode = fit.key === key ? fit.mode : 'four'

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    const el = boxRef.current
    const grid = el?.firstElementChild as HTMLElement | null
    if (!el || !grid) return
    const overflow = grid.scrollWidth > el.clientWidth + 1
    const next = overflow ? ORDER[ORDER.indexOf(mode) + 1] ?? mode : mode
    if (fit.key !== key || fit.mode !== next) setFit({ key, mode: next })
  }, [key, mode, fit.key, fit.mode])

  return [boxRef, mode]
}
