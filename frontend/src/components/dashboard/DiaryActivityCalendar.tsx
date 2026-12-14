import { useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { buildWeeks, calendarMove, countByDate, defaultFocusDay, DIARY_CALENDAR_WEEKS as WEEKS } from '@/lib/diary-calendar'
import { chartTipPlacement } from '@/lib/chart-tip'
import { useMeasuredWidth } from '@/lib/use-measured-width'

// 영농 일지 기록 달력 — 최근 18주 동안 일지를 쓴 날을 칸으로 채운다(GitHub 잔디처럼).
// 칸을 누르면 그날 기록으로 목록을 거른다. 기록은 이 브라우저에만 저장된 것이라 그대로 센다.
// 칸 크기는 실제 폭에 맞춰 정한다(18주가 늘 한 화면에). 글자는 14px 그대로(DESIGN §5 차트 예외).
// 칸을 가리키거나 키보드로 고르면 날짜와 기록 수를 말풍선으로 보여 준다(같은 내용이 aria-label에도 있다).
// 키보드: 달력 전체가 Tab 한 번(고른 날, 없으면 마지막 기록 날). 화살표 ↑↓ 하루, ←→ 한 주, Home/End 그 요일 줄 처음·끝, Enter·Space 고르기.
// 화면 읽기용 줄(row)은 화면과 같게 요일 줄(일~토), 칸은 주(열)다.

const GAP = 3
const LABEL_W = 22
const TOP = 18
const MIN_PITCH = 12
const MAX_PITCH = 22
const DAY_LABELS = ['일', '월', '화', '수', '목', '금', '토']
// 말풍선이 달력 상자 밖으로 나가지 않게 가장자리에서 띄우는 거리(px)
const TIP_EDGE = 70

function level(n: number) {
  if (n <= 0) return 0
  if (n === 1) return 1
  if (n === 2) return 2
  return 3
}

const FILL = ['var(--orfa-tint)', '#b9d7fc', '#6aa8f8', 'var(--orfa-brand)']

type Tip = { value: string; date: string; left: number; top: number; caretDx: number }

export default function DiaryActivityCalendar({
  dates,
  selected,
  onSelect,
  today,
}: {
  dates: string[]
  selected: string | null
  onSelect: (date: string | null) => void
  today?: Date
}) {
  const [boxRef, boxWidth] = useMeasuredWidth<HTMLDivElement>(LABEL_W + WEEKS * 17)
  const wrapRef = useRef<HTMLDivElement>(null)
  const [tip, setTip] = useState<Tip | null>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  // 키보드 초점이 머무는 칸(로빙 tabindex) — 사용자가 옮기기 전에는 고른 날 → 마지막 기록 날 → 오늘
  const [focusDay, setFocusDay] = useState<string | null>(null)
  const counts = useMemo(() => countByDate(dates), [dates])
  const todayKey = today ? today.toDateString() : new Date().toDateString()
  const weeks = useMemo(() => buildWeeks(new Date(todayKey)), [todayKey])
  const firstDay = weeks[0].find(Boolean) ?? ''
  const inRange = Object.entries(counts).filter(([d]) => d >= firstDay)
  const activeDays = inRange.length
  const total = inRange.reduce((sum, [, n]) => sum + n, 0)
  const validFocus = focusDay && weeks.some((week) => week.includes(focusDay)) ? focusDay : null
  const tabDay = validFocus ?? defaultFocusDay(weeks, counts, selected)

  function onGridKey(event: KeyboardEvent<SVGSVGElement>) {
    const target = calendarMove(weeks, tabDay, event.key)
    if (!target || target === tabDay) return
    // 갈 칸이 있을 때만 막는다 — 가장자리에서는 상자 가로 스크롤이 그대로 된다
    event.preventDefault()
    setFocusDay(target)
    const el = svgRef.current?.querySelector<SVGRectElement>(`[data-day="${target}"]`)
    el?.focus({ preventScroll: true })
    el?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
  }

  const pitch = Math.max(MIN_PITCH, Math.min(MAX_PITCH, Math.floor((boxWidth - LABEL_W) / weeks.length)))
  const cell = pitch - GAP
  const width = LABEL_W + weeks.length * pitch
  const height = TOP + 7 * pitch

  // 달이 바뀌는 열 위에 월 표시. 다음 표시와 두 칸 안으로 붙으면(첫 열이 지난달 끝 며칠뿐일 때) 앞의 것을 뺀다
  const monthStarts = weeks.flatMap((week, w) => {
    const first = week.find(Boolean)
    if (!first) return []
    const prev = w > 0 ? weeks[w - 1].find(Boolean) : null
    const month = first.slice(5, 7)
    return !prev || prev.slice(5, 7) !== month ? [{ w, label: `${Number(month)}월` }] : []
  })
  const months = monthStarts.filter((m, i) => {
    const next = monthStarts[i + 1]
    return !next || (next.w - m.w) * pitch >= 34
  })

  // 말풍선은 가로 스크롤 상자 밖(겉 상자)에 둔다 — 스크롤 상자 안에 두면 위쪽이 잘린다
  function showTip(target: Element, value: string, date: string) {
    const wrap = wrapRef.current
    if (!wrap) return
    const w = wrap.getBoundingClientRect()
    const r = target.getBoundingClientRect()
    setTip({ value, date, top: r.top - w.top, ...chartTipPlacement(r.left + r.width / 2 - w.left, w.width, TIP_EDGE) })
  }

  return (
    <div>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[1.0625rem] font-semibold text-[var(--orfa-text-soft)]">
          최근 {WEEKS}주 · <span className="orfa-numeric text-[var(--orfa-ink)]">{activeDays}일</span> 기록
          {total > activeDays ? <span className="orfa-numeric font-normal text-[var(--orfa-muted)]"> (총 {total}건)</span> : null}
        </p>
        {selected ? (
          <button
            type="button"
            onClick={() => onSelect(null)}
            className="orfa-press min-h-9 rounded-[var(--orfa-radius-control)] px-2.5 text-[1.0625rem] font-medium text-[var(--orfa-brand-deep)] hover:bg-[var(--orfa-brand-softer)]"
          >
            전체 보기
          </button>
        ) : null}
      </div>
      <div ref={wrapRef} className="relative">
        <div
          ref={boxRef}
          className="overflow-x-auto pb-1 [contain:inline-size]"
          role="region"
          aria-label="영농 일지 기록 달력"
          onScroll={() => setTip(null)}
        >
          <svg ref={svgRef} width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="block" role="grid" aria-label={`최근 ${WEEKS}주 중 ${activeDays}일 기록`} onKeyDown={onGridKey}>
            {months.map((m) => (
              <text key={`${m.w}`} x={LABEL_W + m.w * pitch} y={12} fontSize={14} fill="var(--orfa-muted)">
                {m.label}
              </text>
            ))}
            {[1, 3, 5].map((d) => (
              <text key={d} x={0} y={TOP + d * pitch + cell / 2 + 5} fontSize={14} fill="var(--orfa-faint)">
                {DAY_LABELS[d]}
              </text>
            ))}
            {DAY_LABELS.map((dayLabel, d) => (
              <g key={dayLabel} role="row" aria-label={`${dayLabel}요일`}>
                {weeks.map((week, w) => {
                  const day = week[d]
                  if (!day) return null
                  const n = counts[day] ?? 0
                  const isSel = selected === day
                  const x = LABEL_W + w * pitch
                  const y = TOP + d * pitch
                  const dateText = `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 ${dayLabel}요일`
                  const value = n ? `기록 ${n}건` : '기록 없음'
                  const label = `${dateText}, ${value}`
                  return (
                    <rect
                      key={day}
                      data-day={day}
                      x={x} y={y} width={cell} height={cell} rx={3}
                      fill={FILL[level(n)]}
                      stroke={isSel ? 'var(--orfa-ink)' : 'none'}
                      strokeWidth={isSel ? 2 : 0}
                      role="gridcell"
                      aria-label={label}
                      aria-selected={isSel}
                      aria-disabled={n ? undefined : true}
                      tabIndex={day === tabDay ? 0 : -1}
                      style={{ cursor: n ? 'pointer' : 'default' }}
                      onClick={() => {
                        if (!n) return
                        setFocusDay(day)
                        onSelect(isSel ? null : day)
                      }}
                      onKeyDown={(e) => {
                        if (n && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          onSelect(isSel ? null : day)
                        }
                      }}
                      onPointerEnter={(e) => {
                        if (e.pointerType !== 'touch') showTip(e.currentTarget, value, dateText)
                      }}
                      onPointerLeave={() => setTip(null)}
                      onFocus={(e) => { setFocusDay(day); showTip(e.currentTarget, value, dateText) }}
                      onBlur={() => setTip(null)}
                    />
                  )
                })}
              </g>
            ))}
          </svg>
        </div>
        {tip ? (
          <div
            className="orfa-chart-tip"
            style={{ left: tip.left, top: tip.top, ['--caret-dx' as string]: `${tip.caretDx}px` }}
            aria-hidden="true"
          >
            <strong className="orfa-numeric">{tip.value}</strong>
            <span>{tip.date}</span>
          </div>
        ) : null}
      </div>
      <div className="mt-1.5 flex items-center justify-end gap-1.5 text-[1.0625rem] text-[var(--orfa-muted)]" aria-hidden="true">
        적음
        {FILL.map((c, i) => (
          <span key={i} className="inline-block size-3.5 rounded-[3px]" style={{ backgroundColor: c }} />
        ))}
        많음
      </div>
    </div>
  )
}
