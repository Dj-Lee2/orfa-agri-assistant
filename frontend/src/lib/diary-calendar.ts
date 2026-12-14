// 영농 일지 기록 달력의 날짜 계산(화면 컴포넌트와 분리 — 테스트·재사용용).

export const DIARY_CALENDAR_WEEKS = 18

function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

function addDays(d: Date, n: number) {
  const next = new Date(d)
  next.setDate(next.getDate() + n)
  return next
}

/** 기록 날짜 목록 → { 'YYYY-MM-DD': 건수 } (형식이 틀린 값은 버린다) */
export function countByDate(dates: string[]): Record<string, number> {
  const out: Record<string, number> = {}
  dates.forEach((d) => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(d)) out[d] = (out[d] ?? 0) + 1
  })
  return out
}

/** 오늘이 들어 있는 주를 마지막 열로, 일요일 시작 weeks주 칸(열=주, 행=요일). 앞날은 null */
export function buildWeeks(today: Date, weeks = DIARY_CALENDAR_WEEKS): (string | null)[][] {
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate())
  const start = addDays(end, -(end.getDay() + (weeks - 1) * 7))
  const todayIso = iso(end)
  return Array.from({ length: weeks }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => {
      const day = iso(addDays(start, w * 7 + d))
      return day > todayIso ? null : day
    }),
  )
}

type Weeks = (string | null)[][]

function locate(weeks: Weeks, day: string): [number, number] | null {
  for (let w = 0; w < weeks.length; w += 1) {
    const d = weeks[w].indexOf(day)
    if (d >= 0) return [w, d]
  }
  return null
}

/** 달력에 Tab으로 들어올 칸 — 고른 날 → 가장 최근 기록 날 → 오늘(마지막 칸) */
export function defaultFocusDay(weeks: Weeks, counts: Record<string, number>, selected: string | null): string | null {
  if (selected && locate(weeks, selected)) return selected
  const days = weeks.flat().filter((d): d is string => Boolean(d))
  for (let i = days.length - 1; i >= 0; i -= 1) if (counts[days[i]]) return days[i]
  return days.at(-1) ?? null
}

/**
 * 화살표로 옮겨 갈 칸(화면 모양 그대로: 열=주, 줄=요일). 갈 칸이 없으면 null.
 * ↑↓ 하루(같은 주 안), ←→ 한 주, Home/End 그 요일 줄의 처음·끝.
 */
export function calendarMove(weeks: Weeks, from: string | null, key: string): string | null {
  if (!from) return null
  const at = locate(weeks, from)
  if (!at) return null
  const [w, d] = at
  const pick = (nw: number, nd: number) => weeks[nw]?.[nd] ?? null
  switch (key) {
    case 'ArrowUp': return d > 0 ? pick(w, d - 1) : null
    case 'ArrowDown': return d < 6 ? pick(w, d + 1) : null
    case 'ArrowLeft': return pick(w - 1, d)
    case 'ArrowRight': return pick(w + 1, d)
    case 'Home': {
      for (let i = 0; i < weeks.length; i += 1) if (weeks[i][d]) return weeks[i][d]
      return null
    }
    case 'End': {
      for (let i = weeks.length - 1; i >= 0; i -= 1) if (weeks[i][d]) return weeks[i][d]
      return null
    }
    default: return null
  }
}
