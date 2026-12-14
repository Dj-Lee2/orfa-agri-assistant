import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CalendarItem, CalendarScheduleResponse } from '@/types/calendar'
import { BADGE_GLYPH } from '@/lib/calendar-badge-copy'
import { SOURCE_LABEL } from '@/lib/calendar-source-copy'
import { GANTT_DRAG_CAPTION, GANTT_DRAG_HINT, isoToSerial, keyboardDayStep, plantingMovedMessage, shiftIsoDate, snapDeltaDays } from '@/lib/calendar-gantt'
import {
  assignLanes,
  buildTimelineModel,
  estimateTextWidth,
  monthSpans,
  placePinLabels,
  shortDate,
  tenDayColumns,
  timelineTooltip,
  type PlacedLabel,
  type TimelineTask,
} from '@/lib/calendar-timeline'

// 작업 일정 타임라인(2026-10 개편, 옛 CalendarGantt 대체).
//   가로축: 농사로 농작업 달력식 월 + 상·중·하순 격자
//   몸통: 재배기간 띠 하나 — 점 작업은 띠 위 표시점(●○)에서 위·아래로 번갈아 핀을 세워 이름·날짜,
//        기간 작업은 띠 안 막대(겹치면 2단)
//   심는 날(▣) 손잡이(2026-10-05 형님 선택 C안): 머리글 바로 아래 '심는 날' 전용 줄에 알약(◂ 이앙 5/30 ▸).
//        띠 위에는 작은 ▣ 눈금(먹색 채움·겨자색 테두리 — 연한 띠·남색 막대 어디서나 보이는 유일한 보색)만 두고,
//        점선으로 알약과 잇는다. 누르자마자 끌리고, 끄는 동안 다른 핀은 포인터를 받지 않으며, 이동·놓기는
//        window 에서 받아 어떤 핀 아래를 지나도(분얼비 등) 끊기지 않는다. 핀 DOM 순서는 응답 순서로 고정.
//   공통: 오늘 세로선, 지난 작업은 모양만 흐리게(글은 그대로), 올해 모드 출처 배지, ←/→ 키(§F),
//        호버·포커스 툴팁(§C-1), 표 행과 양방향 강조(§C-2), 비교 지역 겹쳐 보기(§C-4). 애니메이션 없음(§C-5).

const PAD_L = 16
const PAD_R = 16
const FONT = 15
// 간트 상·중·하·띠 이름 — DESIGN.md 예외 단계(그래프 눈금 14px)보다 작게 두지 않는다(2026-11)
const FONT_SMALL = 14
const HEAD_MONTH = 26 // 월 머리 띠 높이
const HEAD_PART = 22 // 상·중·하 머리 높이
const HEAD_YEAR = 20 // 연도 줄 높이(해가 바뀌는 일정에만)
const HEAD_TODAY = 22 // 오늘 전용 줄 높이(오늘이 축 안에 있을 때만)
// 머리글(2026-10-05 형님 선택 A안): 연도 띠(해가 바뀔 때만) → 월 띠 → 상·중·하순 띠 → 오늘만 쓰는 얇은 줄.
const LEVEL_H = 38 // 핀 라벨 한 줄 높이
const BAND_H = 28
const LABEL_H = 24
const MARKER_R = 7
const HANDLE_R = 13 // 심는 날 손잡이 반지름(툴팁 자리 계산용)
const HANDLE_ROW_H = 32 // 심는 날 줄 높이
const TICK = 12 // 띠 위 ▣ 눈금 한 변
const TICK_STROKE = 'var(--orfa-mustard)' // 눈금·알약 테두리 — 남색 계열 화면의 유일한 보색

const FILL: Record<string, string> = {
  gdd: 'var(--orfa-brand)',
  offset: 'var(--orfa-placeholder)',
  input: 'var(--orfa-ink-soft)',
}

type Props = {
  data: CalendarScheduleResponse
  startDate: string
  today: string
  activeKey?: string | null
  onActiveKeyChange?: (key: string | null) => void
  plantingDate?: string
  draggable?: boolean
  onPlantingPreview?: (nextIso: string) => void
  onPlantingCommit?: (nextIso: string) => void
  compareSchedules?: CalendarItem[] | null
  compareLabel?: string
  currentLabel?: string
}

export default function CalendarTimeline({
  data,
  startDate,
  today,
  activeKey = null,
  onActiveKeyChange,
  plantingDate,
  draggable = false,
  onPlantingPreview,
  onPlantingCommit,
  compareSchedules = null,
  compareLabel,
  currentLabel,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const [width, setWidth] = useState(720)
  const [dragDomain, setDragDomain] = useState<[number, number] | null>(null)
  const dragRef = useRef<{ originClientX: number; originStart: string; pointerId: number; last: string; pxPerDay: number } | null>(null)
  const plantIso = plantingDate ?? startDate
  const dragging = dragDomain !== null

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => setWidth(Math.max(360, el.clientWidth))
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const model = useMemo(
    () => buildTimelineModel(data, today, { frozenDomain: dragDomain, plantingOverride: plantIso }),
    [data, today, dragDomain, plantIso],
  )
  const { domainMin, domainMax } = model
  const plotLeft = PAD_L
  const plotRight = Math.max(plotLeft + 60, width - PAD_R)
  const plotW = plotRight - plotLeft
  const span = Math.max(1, domainMax - domainMin)
  const pxPerDay = plotW / span
  const xOf = (serial: number) => plotLeft + ((serial - domainMin) / span) * plotW

  // 비교 지역 겹쳐 보기(§C-4)
  const compareByKey = useMemo(() => {
    const m = new Map<string, { start: number; end: number }>()
    if (compareSchedules) {
      for (const it of compareSchedules) {
        const s = isoToSerial(it.date)
        const e = it.date_end ? isoToSerial(it.date_end) : s
        m.set(`${it.type}:${it.name}`, { start: s, end: e === s ? s + 1 : e })
      }
    }
    return m
  }, [compareSchedules])
  const hasOverlay = compareByKey.size > 0

  // 핀 라벨 배치 — 심는 날(draggable)은 빼고 배치한 뒤, 심는 날 라벨은 그 사이 빈 줄에 따로 둔다
  const handleTask = model.tasks.find((t) => t.draggable) ?? null
  const pinTasks = useMemo(() => model.tasks.filter((t) => !t.draggable), [model.tasks])

  // 심는 날을 옮기면(화살표 키·끌어 놓기) 확정한 날짜를 한 번만 알린다(§F 접근성). 끄는 동안은 알리지 않고,
  // 화살표를 연달아 누르면 마지막 날짜만(0.5초 묶음). 손잡이 이름표가 바뀌는 것만으로는 잘 읽히지 않는다.
  const [moveMessage, setMoveMessage] = useState('')
  const moveTimerRef = useRef<number | null>(null)
  const handleName = handleTask?.name ?? ''
  const announceMove = useCallback((iso: string) => {
    if (moveTimerRef.current) window.clearTimeout(moveTimerRef.current)
    moveTimerRef.current = window.setTimeout(() => {
      moveTimerRef.current = null
      const message = plantingMovedMessage(handleName, iso)
      setMoveMessage((prev) => (prev === message ? `${message}\u00A0` : message))
    }, 500)
  }, [handleName])
  useEffect(() => () => { if (moveTimerRef.current) window.clearTimeout(moveTimerRef.current) }, [])
  const labelOf = (t: TimelineTask) => `${BADGE_GLYPH[t.basis]} ${t.name} ${t.dateText}`
  const tagOf = (t: TimelineTask) => (t.source && t.basis === 'gdd' ? SOURCE_LABEL[t.source] : null)
  const labelWidthOf = (t: TimelineTask) => {
    const tag = tagOf(t)
    const tagW = tag ? estimateTextWidth(tag, FONT_SMALL) + 18 : 0
    return estimateTextWidth(labelOf(t), FONT) + 12 + tagW
  }
  const placedPins = useMemo(() => {
    const points = pinTasks.map((t) => ({ x: t.point ? xOf(t.start) : (xOf(t.start) + xOf(t.end)) / 2, width: labelWidthOf(t) }))
    return placePinLabels(points, plotLeft, plotRight, 10, 3)
    // xOf 는 domain·width 에서만 유도되므로 그 둘을 의존성으로 둔다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pinTasks, domainMin, domainMax, width])
  const placedByKey = useMemo(() => {
    const m = new Map<string, PlacedLabel>()
    pinTasks.forEach((t, i) => m.set(t.key, placedPins[i]))
    return m
  }, [pinTasks, placedPins])
  const handleX = handleTask ? xOf(handleTask.start) : 0
  const aboveLevels = 1 + Math.max(0, ...placedPins.filter((p) => p.side === 'above').map((p) => p.level))
  const belowLevels = 1 + Math.max(0, ...placedPins.filter((p) => p.side === 'below').map((p) => p.level))

  const months = monthSpans(domainMin, domainMax)
  const cols = tenDayColumns(domainMin, domainMax)
  const multiYear = months.length > 0 && months[months.length - 1].year !== months[0].year
  const yearTop = multiYear ? HEAD_YEAR : 0 // 해가 바뀔 때만 연도 줄
  const monthTop = yearTop
  const partTop = monthTop + HEAD_MONTH
  const todayRowTop = partTop + HEAD_PART // 오늘 전용 줄
  const todayRowH = model.todayInDomain ? HEAD_TODAY : 0 // 오늘이 축 안에 있을 때만
  const handleRowTop = todayRowTop + todayRowH // 심는 날 줄
  const handleRowH = handleTask ? HANDLE_ROW_H : 0
  const HEAD = handleRowTop + handleRowH
  const BAND_Y = HEAD + 12 + aboveLevels * LEVEL_H
  const footTop = BAND_Y + BAND_H + 10 + belowLevels * LEVEL_H
  const height = footTop + 8
  const markerY = BAND_Y + BAND_H / 2

  const spans = model.tasks.filter((t) => !t.point)
  const lanes = assignLanes(spans, 2)
  const laneH = (BAND_H - 4) / lanes.count

  // 드래그(§F) — 이동·놓기는 window 에서 받는다: 손잡이가 다른 핀 아래를 지나도, 포인터가 svg 밖으로
  // 나가도 끊기지 않는다(element capture 는 끌다가 순서가 바뀌어 노드가 재배치되면 풀린다).
  const previewRef = useRef(onPlantingPreview)
  const commitRef = useRef(onPlantingCommit)
  useEffect(() => {
    previewRef.current = onPlantingPreview
    commitRef.current = onPlantingCommit
  }, [onPlantingPreview, onPlantingCommit])
  const finishDrag = useCallback((commit: boolean) => {
    const d = dragRef.current
    if (!d) return
    dragRef.current = null
    setDragDomain(null)
    // commit=true → 놓은 날짜 확정. commit=false(Esc·취소) → 시작 시점 날짜로 복귀(§F-2).
    commitRef.current?.(commit ? d.last : d.originStart)
    if (commit && d.last !== d.originStart) announceMove(d.last)
  }, [announceMove])
  useEffect(() => {
    if (!dragging) return
    const onMove = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      const next = shiftIsoDate(d.originStart, snapDeltaDays(e.clientX - d.originClientX, d.pxPerDay))
      if (next !== d.last) {
        d.last = next
        previewRef.current?.(next)
      }
    }
    const onUp = (e: PointerEvent) => {
      const d = dragRef.current
      if (!d || e.pointerId !== d.pointerId) return
      finishDrag(true)
    }
    const onCancel = (e: PointerEvent) => {
      const d = dragRef.current
      if (d && e.pointerId === d.pointerId) finishDrag(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        finishDrag(false)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onCancel)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onCancel)
      window.removeEventListener('keydown', onKey)
    }
  }, [dragging, finishDrag])

  // 누르자마자 끌기가 시작된다(2026-10-05 형님 결정). 그냥 클릭해서 뗀 것은 날짜가 안 바뀌므로 무해.
  const onHandlePointerDown = (e: React.PointerEvent<SVGGElement>, task: TimelineTask) => {
    if (!task.draggable || !draggable || !onPlantingPreview) return
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    dragRef.current = { originClientX: e.clientX, originStart: plantIso, pointerId: e.pointerId, last: plantIso, pxPerDay }
    onActiveKeyChange?.(task.key)
    setDragDomain([domainMin, domainMax])
  }
  const onKeyDown = (e: React.KeyboardEvent<SVGGElement>, task: TimelineTask) => {
    if (e.key === 'Escape') {
      onActiveKeyChange?.(null)
      e.currentTarget.blur?.()
      return
    }
    if (!task.draggable || !draggable || !onPlantingCommit) return
    const step = keyboardDayStep(e.key, e.shiftKey)
    if (step === null) return
    e.preventDefault()
    const next = shiftIsoDate(plantIso, step)
    onPlantingCommit(next)
    announceMove(next)
  }

  // 툴팁(§C-1) — 띠(표시점·손잡이) 반대쪽에 둔다. 끄는 동안은 아예 숨긴다.
  const activeTask = model.tasks.find((t) => t.key === activeKey) ?? null
  const tip = activeTask && !dragging ? timelineTooltip(activeTask) : null
  const activePlaced = activeTask && !activeTask.draggable ? (placedByKey.get(activeTask.key) ?? null) : null
  const labelYOf = (p: { side: 'above' | 'below'; level: number }) =>
    p.side === 'above' ? BAND_Y - 16 - p.level * LEVEL_H : BAND_Y + BAND_H + 30 + p.level * LEVEL_H
  const TIP_W = 240
  let tipStyle: React.CSSProperties = {}
  if (activePlaced) {
    // 라벨 상자 옆(오른쪽에 자리가 있으면 오른쪽, 없으면 왼쪽), 띠에서 먼 쪽으로 늘어뜨린다
    const right = activePlaced.labelLeft + activePlaced.labelWidth + 14 + TIP_W <= width
    const left = right ? activePlaced.labelLeft + activePlaced.labelWidth + 14 : Math.max(0, activePlaced.labelLeft - 20 - TIP_W)
    const above = activePlaced.side === 'above'
    const y = (above ? labelYOf(activePlaced) + LABEL_H - 14 : labelYOf(activePlaced) - 14) + (hasOverlay ? 24 : 0)
    tipStyle = above ? { left, bottom: `calc(100% - ${y}px)` } : { left, top: y }
  } else if (activeTask?.draggable) {
    // 손잡이 알약: 알약 오른쪽(없으면 왼쪽)에, 심는 날 줄 아래로 늘어뜨린다(머리글 위로 삐져나가지 않게)
    const right = handleX + HANDLE_R + 14 + TIP_W <= width
    const left = right ? handleX + HANDLE_R + 14 : Math.max(0, handleX - HANDLE_R - 14 - TIP_W)
    tipStyle = { left, top: handleRowTop + HANDLE_ROW_H + 4 + (hasOverlay ? 24 : 0) }
  }

  const bandX1 = xOf(model.growthStart)
  const bandX2 = xOf(model.growthEnd)

  // 재배기간 글자 자리: 띠 안 왼쪽(첫 장애물까지 자리가 있으면) → 띠 오른쪽 바깥(비어 있으면) → 띠 아래 왼쪽
  const bandLabel = `재배기간 ${shortDate(model.growthStart)} ~ ${shortDate(model.growthEnd)}`
  const bandLabelW = estimateTextWidth(bandLabel, FONT_SMALL)
  const obstacleR = (t: TimelineTask) => (t.draggable ? TICK : MARKER_R)
  const firstObstacleX = Math.min(plotRight, ...model.tasks.filter((t) => t.end > model.growthStart).map((t) => (t.point ? xOf(t.start) - obstacleR(t) - 2 : xOf(t.start))))
  const bandLabelInside = firstObstacleX - bandX1 >= bandLabelW + 20
  const rightFree = !model.tasks.some((t) => {
    const r = obstacleR(t)
    const a = t.point ? xOf(t.start) - r - 2 : xOf(t.start)
    const b = t.point ? xOf(t.start) + r + 2 : xOf(t.end)
    return b > bandX2 + 4 && a < bandX2 + 12 + bandLabelW
  })
  const bandLabelRight = !bandLabelInside && rightFree && bandX2 + 8 + bandLabelW <= plotRight
  const bandLabelX = bandLabelInside ? bandX1 + 10 : bandLabelRight ? bandX2 + 8 : bandX1 + 2
  const bandLabelY = bandLabelInside || bandLabelRight ? BAND_Y + BAND_H / 2 + 5 : BAND_Y + BAND_H + 13

  const handleAria = (task: TimelineTask) =>
    `${task.name} ${task.dateText}, ${timelineTooltip(task).badgeLabel}. 좌우 화살표로 하루씩, Shift와 함께 7일씩 옮깁니다.`
  const handleOverlay = handleTask ? compareByKey.get(handleTask.matchKey) : undefined
  const handleActive = handleTask ? handleTask.key === activeKey : false
  const handleDateText = handleTask ? shortDate(handleTask.start) : ''

  return (
    <figure ref={containerRef} className="relative m-0" aria-label="작업 일정 타임라인">
      {hasOverlay ? (
        <figcaption className="mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 px-1 text-[0.9375rem] text-[var(--orfa-muted)]">
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm bg-[var(--orfa-brand)]" />
            현재: {currentLabel ?? '선택 지역'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span aria-hidden="true" className="inline-block h-2.5 w-4 rounded-sm border border-dashed border-[var(--orfa-ink)]" />
            비교: {compareLabel ?? '비교 지역'}
          </span>
        </figcaption>
      ) : null}
      {/* 끌기는 가로만 — 띠 어디서 시작한 세로 밀기든 화면은 위아래로 굴러야 한다(touch-none 이면 휴대폰에서 화면이 갇힌다) */}
      <svg width={width} height={height} className="block select-none touch-pan-y" style={dragging ? { cursor: 'grabbing' } : undefined}>
        <desc>달과 상·중·하순 격자 위에 재배기간 띠를 두고, 작업별 날짜를 핀으로 표시한 타임라인입니다.</desc>
        <defs>
          <clipPath id="cal-timeline-plot">
            <rect x={plotLeft} y={0} width={plotW} height={height} />
          </clipPath>
        </defs>

        {/* 연도 줄 — 해가 바뀌는 일정에만 */}
        {yearTop > 0
          ? (() => {
              const years = [...new Set(months.map((m) => m.year))]
              return years.map((y) => {
                const ms = months.filter((m) => m.year === y)
                const x1 = xOf(ms[0].start)
                const x2 = xOf(ms[ms.length - 1].end)
                return (
                  <g key={`y-${y}`} aria-hidden="true">
                    <rect x={x1} y={0} width={x2 - x1} height={HEAD_YEAR} fill="var(--orfa-ink-soft)" />
                    <text x={(x1 + x2) / 2} y={HEAD_YEAR - 6} textAnchor="middle" fontSize={FONT_SMALL} fontWeight={700} fill="#fff" className="orfa-numeric">
                      {y}년
                    </text>
                  </g>
                )
              })
            })()
          : null}
        {/* 월 머리 */}
        {months.map((m, i) => {
          const x1 = xOf(m.start)
          const x2 = xOf(m.end)
          return (
            <g key={`m-${m.year}-${m.month}`} aria-hidden="true">
              <rect x={x1} y={monthTop} width={x2 - x1} height={HEAD_MONTH} fill={i % 2 ? 'var(--orfa-surface-soft)' : 'var(--orfa-brand-softer)'} />
              <text x={(x1 + x2) / 2} y={monthTop + HEAD_MONTH - 8} textAnchor="middle" fontSize={FONT} fontWeight={700} fill="var(--orfa-text)">
                {m.label}
              </text>
            </g>
          )
        })}
        {/* 순 머리 + 세로 격자 */}
        {cols.map((c) => {
          const x1 = xOf(c.start)
          const x2 = xOf(c.end)
          return (
            <g key={`c-${c.year}-${c.month}-${c.part}`} aria-hidden="true">
              <rect x={x1} y={partTop} width={x2 - x1} height={HEAD_PART} fill="#fff" stroke="var(--orfa-line)" strokeWidth={1} />
              {x2 - x1 >= 18 ? (
                <text x={(x1 + x2) / 2} y={partTop + 15} textAnchor="middle" fontSize={FONT_SMALL} fill="var(--orfa-muted)">
                  {c.part}
                </text>
              ) : null}
              <line x1={x1} x2={x1} y1={HEAD} y2={footTop} stroke="var(--orfa-line)" strokeWidth={c.part === '상' ? 1 : 0.6} strokeDasharray={c.part === '상' ? undefined : '2 3'} />
            </g>
          )
        })}
        <line x1={xOf(domainMax)} x2={xOf(domainMax)} y1={HEAD} y2={footTop} stroke="var(--orfa-line)" aria-hidden="true" />
        {/* 오늘 전용 줄 배경 */}
        {todayRowH > 0 ? <rect x={plotLeft} y={todayRowTop} width={plotW} height={todayRowH} fill="#fff" stroke="var(--orfa-line)" strokeWidth={1} aria-hidden="true" /> : null}
        {/* 심는 날 줄 배경 */}
        {handleRowH > 0 ? (
          <g aria-hidden="true">
            <rect x={plotLeft} y={handleRowTop} width={plotW} height={handleRowH} fill="var(--orfa-surface-soft)" stroke="var(--orfa-line)" strokeWidth={1} />
            <text x={plotLeft + 8} y={handleRowTop + handleRowH / 2 + 4} fontSize={FONT_SMALL} fontWeight={600} fill="var(--orfa-muted)">
              심는 날
            </text>
          </g>
        ) : null}

        {/* 재배기간 띠 */}
        <rect x={bandX1} y={BAND_Y} width={Math.max(4, bandX2 - bandX1)} height={BAND_H} rx={BAND_H / 2} fill="var(--orfa-tint)" aria-hidden="true" />
        {/* 기간 작업 막대(띠 안, 겹치면 2단) */}
        {spans.map((task, i) => {
          const x1 = xOf(task.start)
          const x2 = xOf(task.end)
          return (
            <rect
              key={`span-${task.key}`}
              x={x1}
              y={BAND_Y + 2 + lanes.lane[i] * laneH}
              width={Math.max(8, x2 - x1)}
              height={laneH - (lanes.count > 1 ? 1 : 0)}
              rx={Math.min(7, laneH / 2)}
              fill={FILL[task.basis]}
              opacity={task.done && task.key !== activeKey ? 0.6 : 1}
              stroke={task.key === activeKey ? 'var(--orfa-brand-deep)' : 'none'}
              strokeWidth={1.5}
              aria-hidden="true"
            />
          )
        })}

        {/* 심는 날 알약 → 띠 눈금 점선 — 작업 이름표 밑에 깐다(이름표 흰 바탕이 가려 글자 위로 선이 지나가지 않게, 2026-11) */}
        {handleTask ? (
          <line x1={handleX} x2={handleX} y1={handleRowTop + HANDLE_ROW_H - 4} y2={markerY - TICK / 2 - 2} stroke="var(--orfa-ink)" strokeWidth={1.4} strokeDasharray="3 3" aria-hidden="true" />
        ) : null}

        {/* 작업 핀(심는 날 제외) — DOM 순서는 응답 순서로 고정 */}
        {pinTasks.map((task) => {
          const p = placedByKey.get(task.key)!
          const active = task.key === activeKey
          const fill = FILL[task.basis]
          const labelY = labelYOf(p)
          const lineY1 = p.side === 'above' ? labelY + LABEL_H - 14 : BAND_Y + BAND_H
          const lineY2 = p.side === 'above' ? BAND_Y : labelY - 14
          const overlay = compareByKey.get(task.matchKey)
          const tag = tagOf(task)
          const tagW = tag ? estimateTextWidth(tag, FONT_SMALL) + 10 : 0
          const tagX = p.labelLeft + p.labelWidth - tagW - 6
          return (
            <g
              key={task.key}
              tabIndex={0}
              role="img"
              aria-label={`${task.name} ${task.dateText}, ${timelineTooltip(task).badgeLabel}`}
              onMouseEnter={() => {
                if (!dragging) onActiveKeyChange?.(task.key)
              }}
              onMouseLeave={() => {
                if (!dragging) onActiveKeyChange?.(null)
              }}
              onFocus={() => onActiveKeyChange?.(task.key)}
              onBlur={() => onActiveKeyChange?.(null)}
              onKeyDown={(e) => onKeyDown(e, task)}
              style={{ cursor: 'default', outline: 'none', pointerEvents: dragging ? 'none' : undefined }}
            >
              <line x1={p.x} x2={p.x} y1={lineY1} y2={lineY2} stroke={active ? 'var(--orfa-brand-deep)' : 'var(--orfa-placeholder)'} strokeWidth={active ? 2 : 1.4} />
              {/* 비교 지역(§C-4): 점 작업은 비교 날짜에 점선 테두리 원, 기간 작업은 막대 둘레 점선 */}
              {overlay ? (
                <g clipPath="url(#cal-timeline-plot)">
                  {task.point ? (
                    <circle cx={xOf(overlay.start)} cy={markerY} r={MARKER_R + 2} fill="none" stroke="var(--orfa-ink)" strokeWidth={1.3} strokeDasharray="3 2" />
                  ) : (
                    <rect x={xOf(overlay.start)} y={BAND_Y - 2} width={Math.max(8, xOf(overlay.end) - xOf(overlay.start))} height={BAND_H + 4} rx={6} fill="none" stroke="var(--orfa-ink)" strokeWidth={1.3} strokeDasharray="3 2" />
                  )}
                </g>
              ) : null}
              {task.point ? (
                <g opacity={task.done && !active ? 0.6 : 1}>
                  <circle cx={p.x} cy={markerY} r={MARKER_R} fill={fill} stroke="#fff" strokeWidth={2} />
                  {task.basis === 'offset' ? <circle cx={p.x} cy={markerY} r={3.5} fill="#fff" /> : null}
                </g>
              ) : null}
              <rect x={p.labelLeft - 6} y={labelY - 14} width={p.labelWidth + 12} height={LABEL_H} rx={6} fill={active ? 'var(--orfa-surface-soft)' : '#fff'} stroke={active ? 'var(--orfa-brand-deep)' : 'var(--orfa-line)'} strokeWidth={1} />
              <text x={p.labelLeft} y={labelY + 3} fontSize={FONT} fontWeight={700} fill="var(--orfa-ink)">
                <tspan fill={fill}>{BADGE_GLYPH[task.basis]}</tspan>
                <tspan dx={4}>{task.name}</tspan>
                <tspan dx={6} fontWeight={400} fill="var(--orfa-text-soft)" className="orfa-numeric">
                  {task.dateText}
                </tspan>
              </text>
              {tag ? (
                <g aria-hidden="true">
                  <rect
                    x={tagX}
                    y={labelY - 11}
                    width={tagW}
                    height={17}
                    rx={4}
                    fill={task.source === 'observed' ? 'var(--orfa-brand-softer)' : task.source === 'forecast' ? 'var(--orfa-surface-soft)' : 'none'}
                    stroke={task.source === 'normal' ? 'var(--orfa-line-strong)' : 'none'}
                    strokeDasharray={task.source === 'normal' ? '2 2' : undefined}
                  />
                  <text x={tagX + tagW / 2} y={labelY + 2} textAnchor="middle" fontSize={FONT_SMALL} fill={task.source === 'observed' ? 'var(--orfa-brand)' : 'var(--orfa-text-soft)'}>
                    {tag}
                  </text>
                </g>
              ) : null}
            </g>
          )
        })}

        {/* 재배기간 글자 — 핀 선 위에 오도록(흰 테두리로 선을 가린다) */}
        <text
          x={bandLabelX}
          y={bandLabelY}
          fontSize={FONT_SMALL}
          fontWeight={600}
          fill={bandLabelInside ? 'var(--orfa-text-soft)' : 'var(--orfa-muted)'}
          stroke={bandLabelInside ? 'var(--orfa-tint)' : '#fff'}
          strokeWidth={4}
          paintOrder="stroke"
          pointerEvents="none"
          aria-hidden="true"
        >
          {bandLabel}
        </text>

        {/* 오늘 기준선 — 라벨은 월·순 글자와 겹치지 않는 전용 줄에 */}
        {model.todayInDomain
          ? (() => {
              const tx = xOf(model.todaySerial)
              const label = '오늘'
              const w = estimateTextWidth(label, FONT_SMALL) + 16
              const lx = Math.min(Math.max(tx - w / 2, plotLeft), plotRight - w)
              return (
                <g aria-hidden="true" pointerEvents="none">
                  <line x1={tx} x2={tx} y1={todayRowTop + HEAD_TODAY} y2={footTop} stroke="var(--orfa-danger)" strokeWidth={1.5} strokeDasharray="4 3" />
                  <rect x={lx} y={todayRowTop + 2} width={w} height={HEAD_TODAY - 4} rx={(HEAD_TODAY - 4) / 2} fill="var(--orfa-danger)" />
                  <text x={lx + w / 2} y={todayRowTop + HEAD_TODAY / 2 + 4} textAnchor="middle" fontSize={FONT_SMALL} fontWeight={700} fill="#fff">
                    {label}
                  </text>
                </g>
              )
            })()
          : null}

        {/* 심는 날 손잡이 — 항상 맨 위(마지막) */}
        {handleTask
          ? (() => {
              const task = handleTask
              const hx = handleX
              const common = {
                tabIndex: 0,
                role: 'button' as const,
                'aria-label': handleAria(task),
                onMouseEnter: () => onActiveKeyChange?.(task.key),
                onMouseLeave: () => {
                  if (!dragging) onActiveKeyChange?.(null)
                },
                onFocus: () => onActiveKeyChange?.(task.key),
                onBlur: () => {
                  if (!dragging) onActiveKeyChange?.(null)
                },
                onKeyDown: (e: React.KeyboardEvent<SVGGElement>) => onKeyDown(e, task),
                onPointerDown: (e: React.PointerEvent<SVGGElement>) => onHandlePointerDown(e, task),
                // 손잡이 위에서는 세로 밀기도 끌기로(엔진이 SVG 안 touch-action 을 따르면) — 띠 나머지는 pan-y
                style: { cursor: dragging ? 'grabbing' : 'grab', outline: 'none', touchAction: 'none' } as React.CSSProperties,
              }
              const overlayMark = handleOverlay ? (
                <g clipPath="url(#cal-timeline-plot)" aria-hidden="true">
                  <circle cx={xOf(handleOverlay.start)} cy={markerY} r={MARKER_R + 2} fill="none" stroke="var(--orfa-ink)" strokeWidth={1.3} strokeDasharray="3 2" />
                </g>
              ) : null
              const pillText = `▣ ${task.name} ${handleDateText}`
              const pw = estimateTextWidth(pillText, FONT_SMALL) + 26
              const ph = HANDLE_ROW_H - 8
              const px = Math.min(Math.max(hx - pw / 2, plotLeft + 62), plotRight - pw)
              const py = handleRowTop + 4
              return (
                <g key={task.key} {...common}>
                  {overlayMark}
                  {/* 띠 위 ▣ 눈금 — 먹색 채움 + 겨자색 테두리 */}
                  <rect x={hx - TICK / 2} y={markerY - TICK / 2} width={TICK} height={TICK} fill="var(--orfa-ink)" stroke={TICK_STROKE} strokeWidth={2.5} aria-hidden="true" />
                  {/* 알약 손잡이 — 테두리도 겨자색으로 눈금과 짝 */}
                  <rect x={px} y={py} width={pw} height={ph} rx={ph / 2} fill={dragging ? 'var(--orfa-ink)' : handleActive ? 'var(--orfa-surface-soft)' : '#fff'} stroke={TICK_STROKE} strokeWidth={2.5} />
                  <text x={px + pw / 2} y={py + ph / 2 + 5} textAnchor="middle" fontSize={FONT_SMALL} fontWeight={700} fill={dragging ? '#fff' : 'var(--orfa-ink)'}>
                    ◂ {task.name} {handleDateText} ▸
                  </text>
                </g>
              )
            })()
          : null}
      </svg>

      {/* 툴팁(§C-1) — 호버·키보드 포커스 공통. 표·API 와 같은 값만 표시한다 */}
      {tip && activeTask ? (
        <div
          role="tooltip"
          className="pointer-events-none absolute z-20 max-w-[240px] rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-3 py-2 text-left shadow-[0_12px_32px_-18px_rgba(25,31,40,0.5)]"
          style={tipStyle}
        >
          <p className="text-[1rem] font-semibold text-[var(--orfa-ink)]">{tip.title}</p>
          <p className="orfa-numeric mt-0.5 text-[0.9375rem] text-[var(--orfa-text)]">{tip.dateText}</p>
          <p className="mt-1 text-[0.9375rem] leading-snug text-[var(--orfa-text-soft)]">
            <span aria-hidden="true" className="mr-1 text-[var(--orfa-brand-deep)]">
              {tip.badgeGlyph}
            </span>
            {tip.badgeLabel}
          </p>
          {tip.basisDetail ? <p className="mt-0.5 text-[0.9375rem] leading-snug text-[var(--orfa-muted)]">{tip.basisDetail}</p> : null}
          {tip.draggableHint ? (
            <p className="mt-1 border-t border-[var(--orfa-line)] pt-1 text-[0.9375rem] text-[var(--orfa-muted)]">{tip.draggableHint}</p>
          ) : null}
        </div>
      ) : null}

      {draggable ? <p className="mt-2 px-1 text-[0.9375rem] leading-relaxed text-[var(--orfa-muted)]">{GANTT_DRAG_CAPTION}</p> : null}

      <p role="status" className="sr-only">{moveMessage}</p>

      <figcaption className="sr-only">
        달과 상·중·하순 격자 위에 재배기간과 작업별 날짜를 표시한 타임라인입니다. 날짜와 계산 방식은 위 표와 같습니다. {GANTT_DRAG_HINT}.
      </figcaption>
    </figure>
  )
}
