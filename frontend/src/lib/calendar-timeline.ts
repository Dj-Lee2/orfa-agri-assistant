import type { CalendarBasis, CalendarItem, CalendarSource } from '@/types/calendar'
import { BADGE_GLYPH, BADGE_LABEL } from './calendar-badge-copy'
import { formatCalendarRange, parseIsoDate } from './calendar-format'
import { DAY_MS, GANTT_DRAG_HINT, isoToSerial, scheduleRowKey } from './calendar-gantt'

// 작업 일정 타임라인(2026-10 개편) 순수 계산 — 렌더(CalendarTimeline.tsx)와 분리해 vitest 로 검증한다.
// 축 좌표는 calendar-gantt 와 같은 절대 일련값(2000-01-01 기준 일수).
// 모양: 농사로식 월·상중하순 격자(가로축) 위에 재배기간 띠 하나를 두고, 작업은 띠 위 표시점에서
// 위·아래로 번갈아 핀을 세워 이름·날짜를 적는다. 기간 작업은 띠 안의 막대.

export type TimelineTask = {
  key: string // 작업 일정 표 행 키(scheduleRowKey) — 양방향 강조
  order: number // API 응답의 원래 순서 — DOM 순서는 이것으로 고정한다(날짜순으로 그리면 끌다가 순서가 바뀌는 순간 노드가 옮겨져 포인터가 끊긴다)
  matchKey: string // 비교 지역 겹쳐 보기 매칭(type:name)
  name: string
  basis: CalendarBasis
  basisDetail: string
  text: string
  source?: CalendarSource
  start: number
  end: number // 점 작업은 start+1
  point: boolean
  date: string
  dateEnd: string | null
  yearOffset: number
  draggable: boolean
  done: boolean // 끝 날짜가 오늘보다 앞
  dateText: string
}

export type TimelineModel = {
  tasks: TimelineTask[] // 시작일 순
  growthStart: number
  growthEnd: number
  domainMin: number // 걸치는 달의 1일
  domainMax: number // 마지막 달의 다음 달 1일
  todaySerial: number
  todayInDomain: boolean
  todayRelation: 'before' | 'inside' | 'after'
}

export function buildTimelineModel(
  data: {
    schedules: CalendarItem[]
    events: CalendarItem[]
    meta: { start_date: string; season_end_date: string }
  },
  today: string,
  opts?: { frozenDomain?: [number, number] | null; plantingOverride?: string | null },
): TimelineModel {
  const todaySerial = isoToSerial(today)
  const tasks: TimelineTask[] = data.schedules.map((item, index) => {
    const isInput = item.basis === 'input'
    const date = isInput && opts?.plantingOverride ? opts.plantingOverride : item.date
    const start = isoToSerial(date)
    const rawEnd = item.date_end && !isInput ? isoToSerial(item.date_end) : start
    const point = !item.date_end || item.date_end === item.date || isInput
    return {
      key: scheduleRowKey(item, index),
      order: index,
      matchKey: `${item.type}:${item.name}`,
      name: item.name,
      basis: item.basis,
      basisDetail: item.basis_detail,
      text: item.text,
      source: item.source,
      start,
      end: point ? start + 1 : rawEnd,
      point,
      date,
      dateEnd: point ? null : item.date_end,
      yearOffset: item.year_offset,
      draggable: isInput,
      done: (point ? start : rawEnd) < todaySerial,
      dateText: formatCalendarRange({ date, date_end: point ? null : item.date_end, year_offset: item.year_offset }),
    }
  })
  tasks.sort((a, b) => a.start - b.start || a.end - b.end)

  const growth = data.events.find((e) => e.type === 'growth_range') ?? null
  const growthStart = isoToSerial(growth?.date ?? data.meta.start_date)
  const growthEnd = isoToSerial(growth?.date_end ?? data.meta.season_end_date)

  let domainMin: number
  let domainMax: number
  if (opts?.frozenDomain) {
    ;[domainMin, domainMax] = opts.frozenDomain
  } else {
    const lo = Math.min(growthStart, isoToSerial(data.meta.start_date), ...tasks.map((t) => t.start))
    const hi = Math.max(growthEnd, isoToSerial(data.meta.season_end_date), ...tasks.map((t) => t.end))
    ;[domainMin, domainMax] = snapDomainToMonths(lo, hi)
  }
  const todayInDomain = todaySerial >= domainMin && todaySerial <= domainMax
  return {
    tasks,
    growthStart,
    growthEnd,
    domainMin,
    domainMax,
    todaySerial,
    todayInDomain,
    todayRelation: todaySerial < domainMin ? 'before' : todaySerial > domainMax ? 'after' : 'inside',
  }
}

const ANCHOR_TIME = parseIsoDate('2000-01-01').getTime()

export function serialToDate(serial: number): Date {
  return new Date(ANCHOR_TIME + serial * DAY_MS)
}

/** 짧은 날짜 'M/D'. */
export function shortDate(serial: number): string {
  const d = serialToDate(serial)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

export type MonthSpan = { start: number; end: number; label: string; year: number; month: number }

/** 도메인에 걸치는 달(1일~다음 달 1일). 머리글·배경 띠용. */
export function monthSpans(domainMin: number, domainMax: number): MonthSpan[] {
  const out: MonthSpan[] = []
  const first = serialToDate(domainMin)
  const cursor = new Date(first.getFullYear(), first.getMonth(), 1)
  for (let i = 0; i < 40; i += 1) {
    const start = Math.round((cursor.getTime() - ANCHOR_TIME) / DAY_MS)
    if (start >= domainMax) break
    const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1)
    const end = Math.round((next.getTime() - ANCHOR_TIME) / DAY_MS)
    if (end > domainMin) {
      out.push({ start, end, label: `${cursor.getMonth() + 1}월`, year: cursor.getFullYear(), month: cursor.getMonth() + 1 })
    }
    cursor.setMonth(cursor.getMonth() + 1)
  }
  return out
}

export type TenDayColumn = { start: number; end: number; part: '상' | '중' | '하'; month: number; year: number }

/** 농사로식 상·중·하순 칸(1~10·11~20·21~말일). 달 경계는 monthSpans 와 같다. */
export function tenDayColumns(domainMin: number, domainMax: number): TenDayColumn[] {
  const out: TenDayColumn[] = []
  for (const m of monthSpans(domainMin, domainMax)) {
    const parts: Array<['상' | '중' | '하', number, number]> = [
      ['상', m.start, m.start + 10],
      ['중', m.start + 10, m.start + 20],
      ['하', m.start + 20, m.end],
    ]
    for (const [part, s, e] of parts) out.push({ start: s, end: e, part, month: m.month, year: m.year })
  }
  return out
}

/** 격자용 도메인: 걸치는 달의 1일 ~ 마지막 달의 다음 달 1일. */
export function snapDomainToMonths(lo: number, hi: number): [number, number] {
  const spans = monthSpans(lo, hi + 1)
  if (!spans.length) return [lo, hi]
  return [spans[0].start, spans[spans.length - 1].end]
}

export type PlacedLabel = {
  index: number
  side: 'above' | 'below'
  level: number // 0 = 띠에 가장 가까운 줄
  x: number // 표시점 x(px)
  labelLeft: number // 글 상자 왼쪽(px)
  labelWidth: number
}

/**
 * 핀 라벨 배치: 날짜순으로 위·아래를 번갈아 두고, 같은 쪽에서 글이 겹치면 한 줄 위로 올린다.
 * x 는 px, width 는 글 폭(px). 글 상자는 표시점을 가운데 두되 plot 범위 안으로 민다.
 * 같은 쪽·같은 줄의 라벨끼리는 gap 이상 떨어진다(겹침 없음 보장).
 */
export function placePinLabels(
  points: { x: number; width: number }[],
  plotLeft: number,
  plotRight: number,
  gap = 8,
  maxLevel = 3,
): PlacedLabel[] {
  const order = points.map((p, i) => ({ ...p, i })).sort((a, b) => a.x - b.x)
  const lanes: Record<'above' | 'below', number[]> = { above: [], below: [] } // 레벨별 마지막 오른쪽 끝
  const out: PlacedLabel[] = []
  order.forEach((p, k) => {
    const side: 'above' | 'below' = k % 2 === 0 ? 'above' : 'below'
    let left = Math.min(Math.max(p.x - p.width / 2, plotLeft), Math.max(plotLeft, plotRight - p.width))
    let level = 0
    const lane = lanes[side]
    while (level <= maxLevel && lane[level] !== undefined && lane[level] + gap > left) {
      level += 1
    }
    if (level > maxLevel) {
      // 자리가 없으면 마지막 줄 오른쪽으로 민다(겹침 방지가 우선)
      level = maxLevel
      left = Math.max(left, lane[level] + gap)
    }
    lane[level] = left + p.width
    out.push({ index: p.i, side, level, x: p.x, labelLeft: left, labelWidth: p.width })
  })
  return out.sort((a, b) => a.index - b.index)
}

/** 글 폭 추정(px) — 한글 1자 ≈ fontSize, 숫자·기호 ≈ 0.58×. 캔버스 측정 없이 배치할 때 쓴다. */
export function estimateTextWidth(text: string, fontSize: number): number {
  let w = 0
  for (const ch of text) {
    const code = ch.charCodeAt(0)
    w += code > 0x2e7f ? fontSize : ch === ' ' ? fontSize * 0.3 : fontSize * 0.58
  }
  return Math.ceil(w)
}

/** 기간 작업을 띠 안 레인에 나눠 담는다(겹치면 다음 레인, 최대 maxLanes). 반환: 작업별 레인 번호. */
export function assignLanes(spans: { start: number; end: number }[], maxLanes = 2): { lane: number[]; count: number } {
  const ends: number[] = []
  const lane = spans.map((s) => {
    let k = ends.findIndex((end) => end <= s.start)
    if (k === -1) {
      k = ends.length
      ends.push(s.end)
    } else ends[k] = s.end
    return Math.min(k, maxLanes - 1)
  })
  return { lane, count: Math.max(1, Math.min(maxLanes, ends.length)) }
}

export type TimelineTooltip = {
  title: string
  dateText: string
  badgeGlyph: string
  badgeLabel: string
  basisDetail: string
  draggableHint: string | null
}

/** 툴팁 — 표·API 와 같은 값만 보여준다(지어내지 않음). */
export function timelineTooltip(task: TimelineTask): TimelineTooltip {
  return {
    title: task.name,
    dateText: task.dateText,
    badgeGlyph: BADGE_GLYPH[task.basis],
    badgeLabel: BADGE_LABEL[task.basis],
    basisDetail: task.basisDetail,
    draggableHint: task.draggable ? GANTT_DRAG_HINT : null,
  }
}
