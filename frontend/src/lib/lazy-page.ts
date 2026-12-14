import { createElement, lazy, type ComponentType } from 'react'

/**
 * React.lazy + 미리 받기. 미리 받아 둔 화면은 Suspense를 거치지 않고 바로 그린다.
 * React 19는 Suspense 대기 화면을 한 번 보이면 최소 약 0.3초 유지해서, 새로고침마다 조각이 이미 와 있어도
 * 사이드바·머리만 있고 본문이 빈 화면이 0.3초 보였다(2026-11 강력 새로고침 전수 조사). main.tsx가 지금 주소의
 * 화면을 먼저 받은 뒤 그리기 시작한다.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyPage<P extends Record<string, any> = Record<string, never>>(factory: () => Promise<{ default: ComponentType<P> }>) {
  let loaded: ComponentType<P> | null = null
  let pending: Promise<{ default: ComponentType<P> }> | null = null
  const load = () => {
    pending ??= factory().then((module) => {
      loaded = module.default
      return module
    }, (error: unknown) => {
      pending = null
      throw error
    })
    return pending
  }
  const Lazy = lazy(load)
  function Page(props: P) {
    return loaded ? createElement(loaded, props) : createElement(Lazy, props)
  }
  Page.preload = () => load().then(() => undefined, () => undefined)
  return Page
}
