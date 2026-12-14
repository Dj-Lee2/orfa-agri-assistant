import { useEffect, useMemo, useRef, useState } from 'react'
import { fetchCalendarSchedule } from '@/api/dashboard/calendar'
import type { CalendarScheduleResponse } from '@/types/calendar'
import { compareRegionSchedules, formatDiffDays } from '@/lib/calendar-region'
import { formatCalendarDate } from '@/lib/calendar-format'
import { CalendarBadge } from './CalendarBadge'
import CalendarRegionSelect, { type CalendarRegionPick } from './CalendarRegionSelect'

// [지역 바꿔보기] 반증 패널 (docs/03 §4-3 · BRIEF D4 — 이 작업의 핵심).
// '우리 동네 전용값'이라는 오해를 문구가 아니라 사용자의 클릭으로 반증한다.
// 비교 지역을 고르면 /schedule 을 한 번 더 호출해 항목별 두 날짜·차이일수·basis 배지를
// 나란히 놓고, M(지역 바꿔도 같은 건수)을 실제 응답 비교로 산출해 집계 문장을 붙인다.
//
// 심는 날(start)이 바뀌면(간트 드래그 포함) 선택한 비교 지역을 유지한 채 디바운스로
// 다시 조회한다 — 간트 오버레이(§C-4)가 드래그를 따라 항상 같은 심는 날끼리 비교하도록.

type CompareState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: CalendarScheduleResponse }

export default function CalendarRegionCompare({
  baseData,
  baseLabel,
  crop,
  start,
  weatherLabel,
  onCompareChange,
}: {
  baseData: CalendarScheduleResponse
  baseLabel: string
  crop: string
  start: string
  weatherLabel: string
  // 간트 오버레이용으로 비교 응답을 상위(CalendarPage)로 올린다(§C-4). 없으면 미사용.
  onCompareChange?: (payload: { schedules: CalendarScheduleResponse['schedules']; label: string } | null) => void
}) {
  const [sido, setSido] = useState('')
  const [pick, setPick] = useState<CalendarRegionPick | null>(null)
  const [state, setState] = useState<CompareState>({ kind: 'idle' })
  const requestRef = useRef(0)

  // crop/start/비교지역이 바뀌면 선택 유지한 채 디바운스 재조회. (없으면 idle)
  useEffect(() => {
    if (!pick) {
      setState({ kind: 'idle' })
      return
    }
    const requestId = requestRef.current + 1
    requestRef.current = requestId
    setState({ kind: 'loading' })
    const timer = window.setTimeout(() => {
      void fetchCalendarSchedule(crop, start, pick.code).then((result) => {
        if (requestRef.current !== requestId) return
        if (result.ok) setState({ kind: 'ready', data: result.data })
        else setState({ kind: 'error', message: result.message })
      })
    }, 180)
    return () => window.clearTimeout(timer)
  }, [crop, start, pick])

  const compare = useMemo(
    () => (state.kind === 'ready' ? compareRegionSchedules(baseData, state.data) : null),
    [baseData, state],
  )

  // 비교 응답을 상위로 올린다(간트 오버레이). ready 일 때만, 그 외에는 null.
  useEffect(() => {
    if (!onCompareChange) return
    if (state.kind === 'ready' && pick) {
      onCompareChange({ schedules: state.data.schedules, label: pick.sigungu })
    } else {
      onCompareChange(null)
    }
  }, [state, pick, onCompareChange])

  // 언마운트 시 오버레이 정리
  useEffect(() => () => onCompareChange?.(null), [onCompareChange])

  const compareLabel = pick?.sigungu ?? ''

  return (
    <section
      aria-label="지역 바꿔보기"
      className="rounded-xl bg-muted/60 p-5 max-md:p-4"
    >
      <h2 className="text-heading text-foreground">지역 바꿔보기</h2>

      <div className="mt-3">
        <CalendarRegionSelect
          idPrefix="cal-compare"
          sido={sido}
          sigungu={compareLabel}
          onSido={(name) => {
            setSido(name)
            setPick(null)
          }}
          onSigungu={setPick}
        />
      </div>

      {state.kind === 'loading' ? (
        <p className="mt-3 text-label font-normal text-muted-foreground" role="status">비교 지역 일정을 불러오는 중입니다…</p>
      ) : null}
      {state.kind === 'error' ? (
        <p className="mt-3 text-label text-danger" role="alert">{state.message}</p>
      ) : null}

      {state.kind === 'ready' && compare ? (
        <div className="mt-4">
          {/* 좁은 화면에서 옆으로 굴리는 표 — 키보드로도 굴릴 수 있게 포커스를 받는 이름 붙은 구역 */}
          <div className="overflow-x-auto" role="region" aria-label={`작업 날짜 비교(${baseLabel} · ${compareLabel})`} tabIndex={0}>
            <table className="w-full min-w-[420px] border-collapse text-body">
              <thead>
                <tr className="border-b border-border text-left text-label text-muted-foreground">
                  <th scope="col" className="py-2 pr-2 font-medium">작업</th>
                  <th scope="col" className="py-2 px-2 font-medium">{baseLabel}</th>
                  <th scope="col" className="py-2 px-2 font-medium">{compareLabel}</th>
                  <th scope="col" className="py-2 pl-2 font-medium">차이</th>
                </tr>
              </thead>
              <tbody>
                {compare.rows.map((row) => (
                  <tr key={`${row.type}-${row.name}`} className="border-b border-[var(--orfa-line)]/60">
                    <td className="py-2 pr-2">
                      <span className="inline-flex items-center gap-1.5 font-medium text-[var(--orfa-ink)]">
                        <CalendarBadge basis={row.basis} weatherLabel={weatherLabel} />
                        {row.name}
                      </span>
                    </td>
                    <td className="orfa-numeric py-2 px-2 text-[var(--orfa-text)]">
                      {formatCalendarDate(row.dateA, row.yearOffsetA)}
                    </td>
                    <td className="orfa-numeric py-2 px-2 text-[var(--orfa-text)]">
                      {row.dateB ? formatCalendarDate(row.dateB, row.yearOffsetB) : '-'}
                    </td>
                    <td
                      className={`orfa-numeric py-2 pl-2 font-semibold ${
                        row.diffDays && row.diffDays !== 0
                          ? 'text-[var(--orfa-brand-deep)]'
                          : 'text-[var(--orfa-muted)]'
                      }`}
                    >
                      {formatDiffDays(row.diffDays, row.basis)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-body font-semibold leading-relaxed text-foreground">→ {compare.sentence}</p>
        </div>
      ) : null}
    </section>
  )
}
