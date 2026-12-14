import type { CalendarThisYearMeta } from '@/types/calendar'
import { formatCalendarDate } from '@/lib/calendar-format'

// 올해 모드 자료 현황 — 어디까지 실측이고 어디부터 예보·평년인지를 숫자로 보여 준다.
// 자료가 없으면 숨기지 않고 '없음'과 이유를 그대로 적는다(조용한 폴백 금지).

function fmt(iso: string): string {
  return formatCalendarDate(iso, 0)
}

export default function CalendarThisYearCard({ meta, compact = false }: { meta: CalendarThisYearMeta; compact?: boolean }) {
  const obs = meta.observed
  const fc = meta.forecast
  return (
    <section
      aria-label="올해 모드 자료 현황"
      className={`rounded-xl border border-border bg-card ${compact ? 'p-4' : 'p-5'}`}
    >
      <h2 className="text-subheading text-foreground">올해 기온으로 계산 중</h2>
      <ul className="mt-1.5 space-y-0.5 text-body leading-relaxed text-foreground">
        <li>
          <span className="inline-block min-w-[3.5em] font-semibold">실측</span>
          {obs.available ? (
            <>
              {fmt(obs.from)} ~ {fmt(obs.through)} ({obs.days}일
              {obs.gaps ? `, 결측 ${obs.gaps}일은 평년으로` : ''})
            </>
          ) : (
            <span className="text-subtle">없음 — {obs.reason}</span>
          )}
        </li>
        <li>
          <span className="inline-block min-w-[3.5em] font-semibold">예보</span>
          {fc.available ? (
            <>
              {fmt(fc.from)} ~ {fmt(fc.through)} ({fc.days}일
              {fc.short_days != null && fc.mid_days != null ? `, 단기 ${fc.short_days}·중기 ${fc.mid_days}` : ''})
            </>
          ) : fc.pending ? (
            <span className="text-subtle" role="status">
              {fc.reason}… 받으면 바로 반영됩니다
            </span>
          ) : (
            <span className="text-subtle">없음</span>
          )}
        </li>
        <li>
          <span className="inline-block min-w-[3.5em] font-semibold">평년</span>
          {meta.normals_from ? <>{fmt(meta.normals_from)}부터</> : <span className="text-subtle">—</span>}
        </li>
      </ul>
      {meta.observed_updated_at ? (
        <p className="mt-2 text-label font-normal text-muted-foreground">실측 수집 {meta.observed_updated_at.replace('T', ' ').slice(0, 16)}</p>
      ) : null}
    </section>
  )
}
