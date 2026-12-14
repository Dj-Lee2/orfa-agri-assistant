import type { MouseEvent } from 'react'
import { cn } from '@/lib/utils'

/**
 * 지운 뒤 5초 동안 보이는 한 줄 — '일지를 지웠습니다 · 되돌리기'(merged #37, 확인 창 대신).
 * 알림 칸(role=status)은 늘 두고 글만 바꾼다(처음부터 글이 든 채 생기는 알림 칸은 읽히지 않을 때가 많다). 비어 있으면 높이 0.
 * '되돌리기'에 초점이 있는 동안은 시간이 멈춘다(onFocus/onBlur). 움직임 없음.
 */
export function UndoStatus({ id, message, onUndo, onPause, onResume, className, pendingClassName, buttonClassName }: {
  id: string
  /** 지운 직후에만 글이 있다. 비어 있으면 아무것도 그리지 않는다(알림 칸만 남음). */
  message: string | null
  onUndo: (event: MouseEvent<HTMLButtonElement>) => void
  onPause: () => void
  onResume: () => void
  className?: string
  pendingClassName?: string
  buttonClassName?: string
}) {
  return (
    <div className={cn('flex flex-wrap items-center gap-x-1.5', className, message && pendingClassName)} data-undo-status>
      <p role="status" id={`${id}-status`} className="min-w-0">{message ?? ''}</p>
      {message ? (
        <>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            id={`${id}-undo`}
            onClick={onUndo}
            onFocus={onPause}
            onBlur={onResume}
            aria-describedby={`${id}-status`}
            className={cn('-my-1 inline-flex min-h-8 items-center rounded-md px-1.5 font-medium underline underline-offset-2 max-md:min-h-11', buttonClassName)}
          >
            되돌리기
          </button>
        </>
      ) : null}
    </div>
  )
}
