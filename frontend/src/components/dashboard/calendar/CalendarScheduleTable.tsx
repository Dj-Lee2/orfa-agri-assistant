import type { CalendarItem } from '@/types/calendar'
import { formatCalendarRange } from '@/lib/calendar-format'
import { scheduleRowKey } from '@/lib/calendar-gantt'
import { BADGE_LABEL } from '@/lib/calendar-badge-copy'
import { CalendarBadge } from './CalendarBadge'
import { SOURCE_LABEL, SOURCE_TOOLTIP } from '@/lib/calendar-source-copy'
import { cn } from '@/lib/utils'
import { useFitColumns } from './use-fit-columns'

// 작업 일정 표 — 각 행: 배지(●○▣) + 작업명 + 날짜 + basis_detail (docs/03 §2-1).
// 엔진 text(시비 요령 등)가 있으면 행 아래 보조 문장으로 노출(§6-2: 툴팁/보조 표기).
// 간트와 표의 양방향 강조는 rowKey로 맞물린다. 강조 상태는
// CalendarPage 가 소유하며, activeKey/onActiveKeyChange 를 넘길 때만 상호작용한다
// (생육단계 표 등 강조가 필요 없는 곳은 넘기지 않으면 정적으로 동작).

function calcText(item: CalendarItem): string {
  return item.basis_detail && item.basis_detail !== BADGE_LABEL[item.basis] ? item.basis_detail : '–'
}

export default function CalendarScheduleTable({
  items,
  weatherLabel,
  today,
  activeKey = null,
  onActiveKeyChange,
}: {
  items: CalendarItem[]
  weatherLabel: string
  today: string
  activeKey?: string | null
  onActiveKeyChange?: (key: string | null) => void
}) {
  const interactive = Boolean(onActiveKeyChange)
  // 칸 폭은 칸마다 다르게(가장 긴 글이 한 줄로 들어가는 폭), 칸 사이 여유는 모두 같게(2026-10-03 형님 지시):
  // max-content 칸 + space-between. 한 줄로 다 못 넣는 폭이면 세 칸(계산을 기준 아래로) → 보조 문장 줄바꿈 순.
  const [ref, mode] = useFitColumns<HTMLDivElement>(items.map((it) => `${it.name}${it.date}${it.date_end}`).join())
  const four = mode === 'four'
  const span = four ? 'col-span-4' : 'col-span-3'
  return (
    <div ref={ref} data-fit={mode}>
    <div role="table" aria-label="작업 일정" className={cn(
      'grid gap-x-6 max-sm:gap-x-3',
      four ? 'grid-cols-[repeat(4,max-content)] justify-between' : mode === 'three' ? 'grid-cols-[repeat(3,max-content)] justify-between' : 'grid-cols-[repeat(3,auto)]',
    )}>
      <div role="row" className={cn(span, 'grid grid-cols-subgrid border-b border-border px-1 py-2 text-label text-muted-foreground')}>
        <span role="columnheader">작업</span>
        <span role="columnheader">날짜</span>
        <span role="columnheader">따라 움직이는 기준</span>
        <span role="columnheader" className={four ? undefined : 'sr-only'}>계산</span>
      </div>
      {items.map((item, index) => {
        const done = (item.date_end ?? item.date) < today
        const rowKey = scheduleRowKey(item, index)
        const highlighted = interactive && rowKey === activeKey
        return (
          <div
            key={`${item.type}-${item.name}-${index}`}
            role="row"
            tabIndex={interactive ? 0 : undefined}
            aria-current={highlighted ? 'true' : undefined}
            onMouseEnter={interactive ? () => onActiveKeyChange?.(rowKey) : undefined}
            onMouseLeave={interactive ? () => onActiveKeyChange?.(null) : undefined}
            onFocus={interactive ? () => onActiveKeyChange?.(rowKey) : undefined}
            onBlur={interactive ? () => onActiveKeyChange?.(null) : undefined}
            className={`${span} grid grid-cols-subgrid border-b border-border px-1 py-2.5 last:border-b-0 ${interactive ? 'rounded-lg outline-none transition-colors' : ''} ${
              highlighted ? 'bg-[var(--orfa-tint)] ring-1 ring-[var(--orfa-brand)]' : ''
            }`}
          >
            <span role="cell" className={`self-baseline whitespace-nowrap text-body font-semibold ${done ? 'text-muted-foreground' : 'text-foreground'}`}>
              {item.name}
            </span>
            {/* 날짜 칸 — 보조 문장(시비 요령 등)은 날짜 바로 아래, 같은 칸 안 */}
            <span role="cell" className="self-baseline">
              <span className={`orfa-numeric block whitespace-nowrap text-body ${done ? 'text-muted-foreground' : 'text-foreground'}`}>
                {formatCalendarRange(item)}
                {item.source ? (
                  // 올해 모드: 그 날짜까지 쌓인 기온 출처(실측/예보/평년)
                  <span
                    className={cn(
                      'ml-2 inline-block rounded-md border px-1.5 py-px align-middle text-label font-medium leading-tight',
                      item.source === 'observed' && 'border-[var(--orfa-brand-soft)] bg-[var(--orfa-brand-softer)] text-[var(--orfa-brand)]',
                      item.source === 'forecast' && 'border-border bg-muted text-foreground',
                      item.source === 'normal' && 'border-dashed border-border text-muted-foreground',
                    )}
                    title={SOURCE_TOOLTIP[item.source]}
                  >
                    {SOURCE_LABEL[item.source]}
                  </span>
                ) : null}
              </span>
              {item.text.trim() ? (
                // 한 줄로 넣을 폭이 있으면 한 줄(날짜 칸 폭이 이 문장만큼), 모자랄 때만 칸 안에서 줄바꿈
                <span className={cn('mt-1 block text-label font-normal leading-relaxed text-muted-foreground', mode === 'wrap' ? '[contain:inline-size]' : 'whitespace-nowrap')}>
                  {item.text.trim()}
                </span>
              ) : null}
            </span>
            <span role="cell" className="self-baseline whitespace-nowrap text-label font-normal leading-snug text-subtle">
              <CalendarBadge basis={item.basis} weatherLabel={weatherLabel}>
                {/* 화면 읽기는 배지 안 sr-only 이름이 읽으므로 보이는 글은 숨긴다(두 번 읽힘 방지) */}
                <span className="ml-0.5" aria-hidden="true">{BADGE_LABEL[item.basis]}</span>
              </CalendarBadge>
              {/* 세 칸 배치: 계산은 기준 바로 아래 같은 칸(따로 줄을 만들면 보조 문장 높이만큼 벌어진다) */}
              {!four ? <span className="mt-0.5 block text-foreground">{calcText(item)}</span> : null}
            </span>
            {four ? (
              <span role="cell" className="self-baseline whitespace-nowrap text-label font-normal leading-snug text-foreground">
                {calcText(item)}
              </span>
            ) : null}
          </div>
        )
      })}
    </div>
    </div>
  )
}
