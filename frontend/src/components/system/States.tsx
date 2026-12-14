import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Callout } from './Callout'

/** 불러오는 중 — 자리를 미리 잡아 화면이 튀지 않게 */
export function LoadingState({ label, className, lines = 3 }: { label: string; className?: string; lines?: number }) {
  return (
    // 0.5초 안에 끝나는 로딩(대부분)은 뼈대를 보이지 않는다 — 새로고침마다 뼈대 → 내용으로 화면이 한 번 더 바뀌었다(2026-11)
    <div role="status" aria-live="polite" className={cn('orfa-late-show rounded-xl border border-border bg-card p-5', className)}>
      <span className="sr-only">{label}</span>
      <div className="h-5 w-40 animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
      {Array.from({ length: lines }, (_, index) => (
        <div key={index} className="mt-3 h-4 animate-pulse rounded-md bg-muted motion-reduce:animate-none" style={{ width: `${90 - index * 15}%` }} />
      ))}
    </div>
  )
}

/** 자료 없음 — 회색, 다음에 할 일 한 줄 */
export function EmptyState({ title, children, action, className }: { title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return <Callout tone="neutral" role="status" title={title} action={action} className={className}>{children}</Callout>
}

/** 오류 — 빨강, '다시 시도' 행동 */
export function ErrorState({ title, children, action, className }: { title: ReactNode; children?: ReactNode; action?: ReactNode; className?: string }) {
  return <Callout tone="danger" role="alert" title={title} action={action} className={className}>{children}</Callout>
}
