/**
 * 지우기 5초 되돌리기 — 확인 창 대신(merged #37). 지운 항목은 바로 화면에서 숨기고, 5초 뒤에 실제로 지운다.
 * 5초 안에 '되돌리기'를 누르면 아무것도 지우지 않은 채 제자리에 다시 보인다.
 *
 * 실제로 지우는 때(commit):
 *  - 5초가 지났을 때('timer')
 *  - 다른 항목을 또 지울 때 — 앞의 것을 먼저 지운다('replaced'). 되돌리기 줄은 늘 하나.
 *  - 화면을 떠날 때(컴포넌트가 사라짐 'unmount', 탭을 닫거나 새로고침 'pagehide')
 * '되돌리기' 단추에 초점이 있는 동안은 시간을 멈추고(pause), 초점이 떠나면 5초를 다시 센다(resume).
 *
 * React와 떨어진 순수 상태 기계라 가짜 타이머로 시험한다(tests/undo-removal.test.ts).
 */

export const UNDO_DELAY_MS = 5000

export type PendingRemoval = { id: string; label: string }
export type CommitReason = 'timer' | 'replaced' | 'unmount' | 'pagehide'

type Timers = {
  set: (callback: () => void, ms: number) => unknown
  clear: (handle: unknown) => void
}

const defaultTimers: Timers = {
  set: (callback, ms) => globalThis.setTimeout(callback, ms),
  clear: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export type UndoableRemoval = {
  /** 지금 숨겨 둔(아직 안 지운) 항목 */
  readonly pending: PendingRemoval | null
  /** 숨기고 5초를 센다. 이미 숨긴 항목이 있으면 그것부터 지운다. */
  remove: (item: PendingRemoval) => void
  /** 숨긴 항목을 되살린다(아무것도 지우지 않음). 되살린 항목을 돌려준다. */
  undo: () => PendingRemoval | null
  /** 기다리지 않고 지금 지운다. */
  flush: (reason: CommitReason) => void
  pause: () => void
  resume: () => void
  /** 실제로 지우는 함수를 바꾼다(React 쪽에서 매 렌더의 최신 함수로) */
  setCommit: (commit: (item: PendingRemoval, reason: CommitReason) => void) => void
}

export function createUndoableRemoval(options: {
  commit: (item: PendingRemoval, reason: CommitReason) => void
  onChange?: (pending: PendingRemoval | null) => void
  delayMs?: number
  timers?: Timers
}): UndoableRemoval {
  const { onChange, delayMs = UNDO_DELAY_MS, timers = defaultTimers } = options
  let commit = options.commit
  let pending: PendingRemoval | null = null
  let handle: unknown = null

  const stop = () => {
    if (handle !== null) timers.clear(handle)
    handle = null
  }
  const start = () => {
    stop()
    handle = timers.set(() => {
      handle = null
      flush('timer')
    }, delayMs)
  }
  const set = (next: PendingRemoval | null) => {
    pending = next
    onChange?.(next)
  }
  const flush = (reason: CommitReason) => {
    stop()
    const item = pending
    if (!item) return
    set(null)
    commit(item, reason)
  }

  return {
    get pending() {
      return pending
    },
    remove(item) {
      if (pending && pending.id !== item.id) flush('replaced')
      set(item)
      start()
    },
    undo() {
      stop()
      const item = pending
      if (item) set(null)
      return item
    },
    flush,
    pause() {
      stop()
    },
    resume() {
      if (pending) start()
    },
    setCommit(next) {
      commit = next
    },
  }
}
