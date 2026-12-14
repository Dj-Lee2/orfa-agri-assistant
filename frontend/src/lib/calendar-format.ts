import type { CalendarItem, CalendarScheduleResponse, CalendarWaterStage } from '@/types/calendar'

// 작기 캘린더 표시 유틸 — 날짜 표기·D-day·오늘 상태 계산.
// 원칙(docs/03 §7-6): 진행률 분모를 만들지 않는다. "심은 후 N일 / 다음 D-N"만 쓴다.

export function parseIsoDate(iso: string): Date {
  const [y, m, d] = iso.split('-').map((v) => Number(v))
  return new Date(y, (m || 1) - 1, d || 1)
}

/** 같은 해면 "5/25", 해가 다르면 "2027-06-16" 전체 표기 (§2-1·§2-2 표기 규칙) */
export function formatCalendarDate(iso: string, yearOffset: number): string {
  if (yearOffset !== 0) return iso
  const d = parseIsoDate(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

function monthDay(iso: string): string {
  const d = parseIsoDate(iso)
  return `${d.getMonth() + 1}/${d.getDate()}`
}

/** 표·막대 설명용 짧은 날짜 — 심은 해 다음 해는 '이듬해 8/4'(2027-08-04 같은 긴 표기가 칸을 넘지 않게) */
function shortSeasonDate(iso: string, yearOffset: number): string {
  if (yearOffset === 0) return monthDay(iso)
  if (yearOffset === 1) return `이듬해 ${monthDay(iso)}`
  return iso
}

export function formatCalendarRange(item: Pick<CalendarItem, 'date' | 'date_end' | 'year_offset'>): string {
  const start = shortSeasonDate(item.date, item.year_offset)
  if (!item.date_end || item.date_end === item.date) return start
  const endOffset = parseIsoDate(item.date_end).getFullYear() - parseIsoDate(item.date).getFullYear() + item.year_offset
  // 같은 해 안의 기간이면 끝에는 '이듬해'를 다시 쓰지 않는다(이듬해 8/4~8/10)
  const end = endOffset === item.year_offset && item.year_offset === 1 ? monthDay(item.date_end) : shortSeasonDate(item.date_end, endOffset)
  return `${start}~${end}`
}

export function daysBetween(fromIso: string, toIso: string): number {
  const from = parseIsoDate(fromIso)
  const to = parseIsoDate(toIso)
  return Math.round((to.getTime() - from.getTime()) / 86400000)
}

export function todayIso(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

export type CalendarTodayInfo = {
  daysSinceStart: number
  currentStage: CalendarWaterStage | null
  nextItem: CalendarItem | null
  nextDday: number | null
  inSeason: boolean
}

/** 오늘 카드 정보 — 분모 없는 D-day 계산 (§2-1 오늘 카드) */
export function buildTodayInfo(data: CalendarScheduleResponse, today: string): CalendarTodayInfo {
  const daysSinceStart = daysBetween(data.meta.start_date, today)

  const currentStage =
    data.water_level.find((stage) => stage.date <= today && today <= stage.date_end) ?? null

  const upcoming = data.schedules
    .filter((item) => item.date > today)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
  const nextItem = upcoming[0] ?? null
  const nextDday = nextItem ? daysBetween(today, nextItem.date) : null

  const inSeason = data.meta.start_date <= today && today <= data.meta.season_end_date

  return { daysSinceStart, currentStage, nextItem, nextDday, inSeason }
}

/** 해넘김 작물 밭 점유 문장 (§2-2) — growth_range가 해를 넘길 때만 */
export function buildFieldOccupancySentence(data: CalendarScheduleResponse): string | null {
  const growth = data.events.find((e) => e.type === 'growth_range')
  if (!growth || !growth.date_end) return null
  const endYearOffset = parseIsoDate(growth.date_end).getFullYear() - parseIsoDate(growth.date).getFullYear()
  if (endYearOffset < 1) return null
  const days = daysBetween(growth.date, growth.date_end)
  const start = formatCalendarDate(growth.date, 0)
  const end = formatCalendarDate(growth.date_end, 0)
  return `이 밭은 ${start}부터 이듬해 ${end}까지 ${days}일 동안 묶입니다.`
}

export function formatDepth(depthCm: number): string {
  return `${depthCm.toFixed(1)}cm`
}
