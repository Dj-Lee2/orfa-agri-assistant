import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** 숫자 칸 — 이름표 + 값 + 단위. 단위는 값과 떨어져 줄바꿈되지 않는다. 테두리 없음. */
export function Stat({ label, value, unit, hint, size = 'md', className }: {
  label: ReactNode
  value: ReactNode
  unit?: ReactNode
  hint?: ReactNode
  size?: 'md' | 'lg'
  className?: string
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className={cn('mt-1 text-foreground tabular-nums', size === 'lg' ? 'text-heading' : 'text-subheading')}>
        <span className="whitespace-nowrap">
          {value}
          {unit ? <span className="ml-0.5 text-label font-normal text-muted-foreground">{unit}</span> : null}
        </span>
        {hint ? <span className="mt-0.5 block text-label font-normal text-muted-foreground">{hint}</span> : null}
      </dd>
    </div>
  )
}

/** 숫자 칸 묶음 — 한 줄에 나란히(좁으면 2열), 칸 사이는 세로 선. */
export function StatGroup({ children, columns = 4, className }: { children: ReactNode; columns?: 2 | 3 | 4; className?: string }) {
  return (
    <dl
      className={cn(
        'grid gap-x-5 gap-y-4 sm:divide-x sm:divide-border sm:[&>*]:pl-5 sm:[&>*:first-child]:pl-0',
        columns === 2 && 'grid-cols-2',
        columns === 3 && 'grid-cols-3',
        columns === 4 && 'grid-cols-2 sm:grid-cols-4',
        className,
      )}
    >
      {children}
    </dl>
  )
}
