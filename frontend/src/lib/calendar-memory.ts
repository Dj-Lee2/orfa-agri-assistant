// 작기 캘린더 — 이 기기 기억(마지막 작물·심는 날)과 내 농장 → 시군구 지역 (2026-11 UX 점검)
import type { Farm } from './farm-store'

export const CALENDAR_LAST_KEY = 'orfa.calendar.last'

export function readCalendarLast(): { crop: string; start: string } {
  try {
    const raw = JSON.parse(window.localStorage.getItem(CALENDAR_LAST_KEY) || '{}') as { crop?: unknown; start?: unknown }
    const crop = typeof raw.crop === 'string' && /^[\w-]{1,40}$/.test(raw.crop) ? raw.crop : ''
    const start = typeof raw.start === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.start) ? raw.start : ''
    return { crop, start }
  } catch {
    return { crop: '', start: '' }
  }
}

export function writeCalendarLast(crop: string, start: string) {
  try {
    if (!crop && !start) window.localStorage.removeItem(CALENDAR_LAST_KEY)
    else window.localStorage.setItem(CALENDAR_LAST_KEY, JSON.stringify({ crop, start }))
  } catch { /* 저장 못 하면 기억하지 않는다 */ }
}

/** 내 농장(토양 법정동 10자리 + 기상 시도·시군구)에서 캘린더 시군구 지역을 만든다. 못 만들면 null */
export function calendarRegionFromFarm(farm: Farm | null | undefined): { code: string; sido: string; sigungu: string } | null {
  const code = farm?.soil?.code
  if (!code || !/^\d{10}$/.test(code)) return null
  const words = (farm?.soil?.label ?? '').split(' ').filter(Boolean)
  const sido = farm?.weather?.sido || words[0] || ''
  const sigungu = farm?.weather?.sigungu || words[1] || ''
  if (!sido || !sigungu) return null
  return { code: `${code.slice(0, 5)}00000`, sido, sigungu }
}
