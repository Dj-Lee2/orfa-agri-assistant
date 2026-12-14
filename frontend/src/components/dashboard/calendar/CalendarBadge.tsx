import type { ReactNode } from 'react'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { BADGE_GLYPH, BADGE_LABEL, badgeTooltip } from '@/lib/calendar-badge-copy'
import type { CalendarBasis } from '@/types/calendar'

// basis 배지 (●○▣) + 명세 문안 툴팁. 문안은 lib/calendar-badge-copy.ts 참조.

const BADGE_TONE: Record<CalendarBasis, string> = {
  gdd: 'text-[var(--orfa-brand-deep)]',
  offset: 'text-[var(--orfa-muted)]',
  input: 'text-[var(--orfa-ink)]',
}

export function CalendarBadge({
  basis,
  weatherLabel,
  children,
}: {
  basis: CalendarBasis
  weatherLabel: string
  children?: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger render={<span className="inline-flex cursor-help items-center gap-1" />}>
        <span aria-hidden="true" className={`text-[1rem] leading-none ${BADGE_TONE[basis]}`}>
          {BADGE_GLYPH[basis]}
        </span>
        <span className="sr-only">{BADGE_LABEL[basis]}</span>
        {children}
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-[320px] whitespace-normal text-left leading-relaxed">
        <p className="font-semibold">{BADGE_GLYPH[basis]} {BADGE_LABEL[basis]}</p>
        <p className="mt-1">{badgeTooltip(basis, weatherLabel)}</p>
      </TooltipContent>
    </Tooltip>
  )
}
