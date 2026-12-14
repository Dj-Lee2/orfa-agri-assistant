import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** 구역 — 제목(h2) + 설명 + 오른쪽 행동. 구역 사이는 32px. */
export function Section({ title, description, actions, children, className, id }: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  id?: string
}) {
  return (
    <section className={cn('mt-8 first:mt-0', className)} aria-labelledby={id ? `${id}-title` : undefined}>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
        <div className="min-w-0">
          <h2 id={id ? `${id}-title` : undefined} className="text-heading text-foreground">{title}</h2>
          {description ? <p className="mt-0.5 text-label font-normal text-muted-foreground">{description}</p> : null}
        </div>
        {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
      </div>
      {children}
    </section>
  )
}
