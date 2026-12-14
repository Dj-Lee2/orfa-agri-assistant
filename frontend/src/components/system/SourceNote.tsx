import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** 출처 한 줄 — 화면 맨 아래. 펼치면 판정 기준 같은 긴 설명. */
export function SourceNote({ children, details, detailsLabel = '판정 기준과 출처', className }: {
  children: ReactNode
  details?: ReactNode
  detailsLabel?: string
  className?: string
}) {
  return (
    <footer data-ui="source-note" className={cn('mt-10 border-t border-border pt-4 text-label font-normal text-muted-foreground', className)}>
      <p>{children}</p>
      {details ? (
        <details className="group mt-2">
          <summary className="inline-flex cursor-pointer list-none items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline max-md:min-h-11 [&::-webkit-details-marker]:hidden">
            {detailsLabel}
            <span aria-hidden="true" className="transition-[rotate] duration-200 group-open:rotate-90">›</span>
          </summary>
          <div className="mt-3 text-body text-subtle">{details}</div>
        </details>
      ) : null}
    </footer>
  )
}
