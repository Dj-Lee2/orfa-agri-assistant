import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TONE_BADGE, TONE_LABEL, type Tone } from './tone'

/** 상태 배지 — 보통·확인·주의·위험. 글자가 없으면 상태 이름을 쓴다. */
export function StatusBadge({ tone, children, className }: { tone: Tone; children?: ReactNode; className?: string }) {
  return (
    <span
      data-ui="status-badge"
      data-tone={tone}
      className={cn('inline-flex h-6 shrink-0 items-center whitespace-nowrap rounded-md px-2 text-label', TONE_BADGE[tone], className)}
    >
      {children ?? TONE_LABEL[tone]}
    </span>
  )
}
