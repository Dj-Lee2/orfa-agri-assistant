import { useEffect, useRef, useState } from 'react'

/**
 * 요소의 실제 안쪽 폭(px)을 잰다. 화면 크기가 바뀌면 다시 잰다(ResizeObserver).
 * 잰 요소에는 `[contain:inline-size]`를 같이 줘야 한다 — 그래야 요소 폭이 안에 그린 그림이 아니라
 * 부모 폭으로 정해져, 그림이 부모를 넓히고 그 폭을 다시 재는 순환이 생기지 않는다.
 */
export function useMeasuredWidth<T extends HTMLElement>(fallback: number) {
  const ref = useRef<T>(null)
  const [width, setWidth] = useState(fallback)
  useEffect(() => {
    const node = ref.current
    if (!node) return
    const measure = () => {
      const next = Math.floor(node.clientWidth)
      if (next > 0) setWidth(next)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  return [ref, width] as const
}
