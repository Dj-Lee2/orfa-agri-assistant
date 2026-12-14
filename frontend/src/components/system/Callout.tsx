import type { ReactNode } from 'react'
import { AlertTriangle, Info, OctagonAlert } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Tone } from './tone'

const ICON = { neutral: Info, info: Info, caution: AlertTriangle, danger: OctagonAlert }
const BOX: Record<Tone, string> = {
  neutral: 'border-border bg-muted',
  info: 'border-border bg-card',
  caution: 'border-caution-line bg-caution-soft',
  danger: 'border-danger-line bg-danger-soft',
}
const ICON_COLOR: Record<Tone, string> = {
  neutral: 'text-muted-foreground',
  info: 'text-foreground',
  caution: 'text-caution',
  danger: 'text-danger',
}

/** 안내 상자 — 아이콘 + 제목 + 본문 + 행동. 주의·위험은 행동을 바꿔야 할 때만. */
export function Callout({ tone = 'info', title, children, action, className, role }: {
  tone?: Tone
  title: ReactNode
  children?: ReactNode
  action?: ReactNode
  className?: string
  role?: 'alert' | 'status'
}) {
  const Icon = ICON[tone]
  return (
    <div
      data-ui="callout"
      role={role ?? (tone === 'danger' || tone === 'caution' ? 'alert' : 'status')}
      className={cn('flex gap-3 rounded-xl border p-4', BOX[tone], className)}
    >
      <Icon className={cn('mt-0.5 size-[18px] shrink-0', ICON_COLOR[tone])} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <p className="text-subheading text-foreground">{title}</p>
        {children ? <div className="mt-1 text-body text-subtle">{children}</div> : null}
        {action ? <div className="mt-3 flex flex-wrap gap-2">{action}</div> : null}
      </div>
    </div>
  )
}
