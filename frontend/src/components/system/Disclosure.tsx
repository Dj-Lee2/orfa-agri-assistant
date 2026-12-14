import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 접기 — '자세히 보기' 하나의 모양. 기본 닫힘. */
export function Disclosure({ summary, children, className, defaultOpen }: {
  summary: ReactNode
  children: ReactNode
  className?: string
  defaultOpen?: boolean
}) {
  return (
    <details data-ui="disclosure" open={defaultOpen} className={cn('group rounded-xl border border-border bg-card', className)}>
      {/* 펼침 화살표는 글 바로 옆(0.5ch) — 넓은 화면에서 오른쪽 끝으로 밀면 글과 떨어져 짝이 안 보인다(merged #71) */}
      <summary className="flex min-h-12 cursor-pointer list-none items-center gap-[0.5ch] px-5 text-subheading text-foreground marker:hidden max-md:px-4 [&::-webkit-details-marker]:hidden">
        <span>{summary}</span>
        <ChevronDown className="size-4 shrink-0 text-muted-foreground transition-[rotate] duration-200 ease-out group-open:rotate-180 motion-reduce:transition-none" aria-hidden="true" />
      </summary>
      <div className="border-t border-border px-5 py-4 max-md:px-4">{children}</div>
    </details>
  )
}
