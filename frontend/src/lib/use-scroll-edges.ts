import { useCallback, useLayoutEffect, useRef, useState } from 'react'

type ScrollEdgeState = { overflowing: boolean; atStart: boolean; atEnd: boolean }

/**
 * 가로 스크롤 컨테이너의 좌/우 끝 도달 여부를 추적한다(S1 잘림 힌트용).
 * 반환한 ref를 스크롤 컨테이너(overflow-x-auto)에 걸고, canScrollLeft/canScrollRight로
 * 가장자리 페이드를 조건 렌더한다. 컨테이너와 내용(첫 자식)을 함께 관측해 뷰포트·내용
 * 폭 변화 모두에 반응한다.
 */
export function useHorizontalScrollEdges<T extends HTMLElement>() {
  const ref = useRef<T>(null)
  const [state, setState] = useState<ScrollEdgeState>({ overflowing: false, atStart: true, atEnd: true })

  const measure = useCallback(() => {
    const el = ref.current
    if (!el) return
    const overflowing = el.scrollWidth - el.clientWidth > 1
    const atStart = el.scrollLeft <= 1
    const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
    setState((prev) =>
      prev.overflowing === overflowing && prev.atStart === atStart && prev.atEnd === atEnd
        ? prev
        : { overflowing, atStart, atEnd },
    )
  }, [])

  // 줄 안 단추가 바뀌면(필터 목록이 새로 옴) 크기 관측만으로는 못 잡을 수 있어 그릴 때마다 한 번 잰다(같으면 상태 그대로)
  useLayoutEffect(() => {
    measure()
  })

  // 첫 그림 전에 재서 흐림이 한 박자 늦게 생기지 않게(layout effect)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    measure()
    el.addEventListener('scroll', measure, { passive: true })
    let observer: ResizeObserver | undefined
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure)
      observer.observe(el)
      if (el.firstElementChild) observer.observe(el.firstElementChild)
    }
    return () => {
      el.removeEventListener('scroll', measure)
      observer?.disconnect()
    }
  }, [measure])

  return {
    ref,
    canScrollLeft: state.overflowing && !state.atStart,
    canScrollRight: state.overflowing && !state.atEnd,
    measure,
  }
}
