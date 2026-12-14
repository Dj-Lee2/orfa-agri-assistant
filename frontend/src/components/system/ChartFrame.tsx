import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type LegendItem = { label: string; color: string; shape?: 'line' | 'bar' | 'band' }

/** 그래프 틀 — 범례는 늘 그래프 위 왼쪽, 요약 글은 화면 읽기용으로. */
export function ChartFrame({ legend, note, summary, children, className }: {
  legend?: LegendItem[]
  note?: ReactNode
  /** 화면 읽기 프로그램용 한 문장 요약 */
  summary?: string
  children: ReactNode
  className?: string
}) {
  return (
    <figure className={cn('m-0', className)}>
      {legend?.length || note ? (
        <div className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-label text-muted-foreground">
          {legend?.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                className={cn(
                  'inline-block',
                  item.shape === 'bar' ? 'size-2.5 rounded-[2px]' : item.shape === 'band' ? 'h-3 w-4 rounded-[3px] border border-border' : 'h-0.5 w-4 rounded-full',
                )}
                style={{ backgroundColor: item.color }}
              />
              {item.label}
            </span>
          ))}
          {note ? <span>{note}</span> : null}
        </div>
      ) : null}
      {summary ? <figcaption className="sr-only">{summary}</figcaption> : null}
      {children}
    </figure>
  )
}
