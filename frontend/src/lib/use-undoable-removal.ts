import { useEffect, useState } from 'react'
import { createUndoableRemoval, type CommitReason, type PendingRemoval } from './undo-removal'

/**
 * 지우기 5초 되돌리기(React 쪽). 지운 항목은 `pending.id`로 화면에서 숨기고, `commit`이 실제로 지운다.
 * 탭을 닫거나 새로고침하면(pagehide) 바로 지우고, 이 화면이 사라질 때(unmount)도 바로 지운다.
 */
export function useUndoableRemoval(commit: (item: PendingRemoval, reason: CommitReason) => void) {
  const [pending, setPending] = useState<PendingRemoval | null>(null)
  const [controller] = useState(() => createUndoableRemoval({ commit, onChange: setPending }))
  // 지울 때는 마지막 렌더의 commit을 쓴다(그 사이 바뀐 목록·함수)
  useEffect(() => {
    controller.setCommit(commit)
  })

  useEffect(() => {
    const onPageHide = () => controller.flush('pagehide')
    window.addEventListener('pagehide', onPageHide)
    return () => {
      window.removeEventListener('pagehide', onPageHide)
      controller.flush('unmount')
    }
  }, [controller])

  return { pending, controller }
}

/** 키보드로 지웠을 때 '되돌리기'(UndoStatus의 `${id}-undo`)로 초점을 옮긴다 — 지운 단추가 사라져 초점이 <body>로 떨어지지 않게. 그린 다음 프레임에. */
export function focusUndoButton(id: string) {
  requestAnimationFrame(() => document.getElementById(`${id}-undo`)?.focus())
}
