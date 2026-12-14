import type { CalendarWaterStage } from '@/types/calendar'
import { formatCalendarRange, formatDepth } from '@/lib/calendar-format'
import { CalendarBadge } from './CalendarBadge'
import { cn } from '@/lib/utils'
import { useFitColumns } from './use-fit-columns'

// 벼 논물 관리 — 단계 리스트 + 수심 막대 (계단 차트 금지, docs/03 §7-4).
// 유기농 충돌 고지는 삭제 불가 항목(§4-1(f)): 관행 기준 물관리표를 유기농 벼
// 농가(우렁이·쌀겨농법)에 그대로 주면 안 되므로 표 바로 아래 상시 노출한다.

const MAX_DEPTH_CM = 8

export default function CalendarWaterSection({
  stages,
  weatherLabel,
  today,
}: {
  stages: CalendarWaterStage[]
  weatherLabel: string
  today: string
}) {
  const [fitRef, fitMode] = useFitColumns<HTMLDivElement>(stages.map((s) => `${s.stage}${s.date}${s.date_end}`).join())
  if (!stages.length) return null

  return (
    <section aria-label="논물 관리" className="rounded-xl border border-border bg-card p-5 max-md:p-4">
      <h2 className="text-heading text-foreground">논물 관리</h2>

      {/* 칸 폭은 가장 긴 글 한 줄, 칸 사이 여유는 모두 같게 — 못 넣으면 줄바꿈 배치 */}
      <div ref={fitRef} data-fit={fitMode} className="mt-3">
      <div className={cn('grid gap-x-6 max-sm:gap-x-3', fitMode === 'wrap' ? 'grid-cols-[repeat(4,auto)]' : 'grid-cols-[repeat(4,max-content)] justify-between')}>
        <div className="col-span-4 grid grid-cols-subgrid border-b border-border px-1 py-2 text-label text-muted-foreground">
          <span>단계</span>
          <span>기간</span>
          <span>수심</span>
          <span>계산 방식</span>
        </div>
        {stages.map((stage) => {
          const isNow = stage.date <= today && today <= stage.date_end
          return (
            <div
              key={stage.stage}
              className={`col-span-4 grid grid-cols-subgrid items-center border-b border-border px-1 py-2.5 last:border-b-0 ${isNow ? 'bg-[var(--orfa-brand-softer)]' : ''}`}
            >
              <span className={cn('text-body font-semibold text-foreground', fitMode !== 'wrap' && 'whitespace-nowrap')}>
                {stage.name.replace('(유수형성기)', '')}
                {stage.name.includes('유수형성기') ? (
                  <span className="ml-1 text-label font-normal text-muted-foreground">(유수형성기)</span>
                ) : null}
                {isNow ? <span className="ml-1 text-label font-semibold text-[var(--orfa-brand)]">← 지금</span> : null}
              </span>
              <span className="orfa-numeric whitespace-nowrap text-body text-foreground">
                {formatCalendarRange({ date: stage.date, date_end: stage.date_end, year_offset: stage.year_offset })}
              </span>
              <span className="orfa-numeric text-body text-foreground">{formatDepth(stage.depth_cm)}</span>
              <span className={cn('flex items-center gap-2 text-label font-normal text-subtle', fitMode !== 'wrap' && 'whitespace-nowrap')}>
                <span
                  aria-hidden="true"
                  className="h-2.5 shrink-0 rounded-sm bg-[var(--orfa-brand)]"
                  style={{ width: `${Math.max(2, (stage.depth_cm / MAX_DEPTH_CM) * 56)}px`, opacity: stage.depth_cm === 0 ? 0.15 : 0.85 }}
                />
                <CalendarBadge basis={stage.basis} weatherLabel={weatherLabel}>
                  <span className="ml-0.5">{stage.basis_detail}</span>
                </CalendarBadge>
              </span>
            </div>
          )
        })}
      </div>
      </div>

      <div className="mt-3 space-y-2 text-label font-normal leading-relaxed text-subtle">
        {/* 유기농 충돌 고지 — 삭제 불가 (§4-1(f)) */}
        <div className="rounded-lg border border-caution-line bg-caution-soft px-4 py-3 text-body text-caution">
          <p>
            ※ 관행 재배 기준의 표준 물관리 값입니다. 우렁이농법은 이앙 직후 6~10cm 담수를 요구하고,
            중간물떼기(0cm)는 우렁이에 해가 됩니다. 쌀겨농법도 초기 담수 유지가 전제입니다.
            유기농으로 재배하신다면 이 표를 그대로 따르지 마십시오.
          </p>
        </div>
      </div>
    </section>
  )
}
