// 날짜 계산 — DatePicker가 쓰는 순수 함수(시간대 영향 없게 연·월·일 숫자만 다룬다).

export type Ymd = { y: number; m: number; d: number } // m: 1~12

export const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const

export function parseIso(iso: string): Ymd | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso)
  if (!match) return null
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])]
  if (m < 1 || m > 12 || d < 1 || d > daysInMonth(y, m)) return null
  return { y, m, d }
}

export function toIso({ y, m, d }: Ymd): string {
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`
}

export function daysInMonth(y: number, m: number): number {
  return new Date(Date.UTC(y, m, 0)).getUTCDate()
}

/** 0 = 일요일 */
export function weekday({ y, m, d }: Ymd): number {
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay()
}

export function addDays(date: Ymd, days: number): Ymd {
  const t = new Date(Date.UTC(date.y, date.m - 1, date.d + days))
  return { y: t.getUTCFullYear(), m: t.getUTCMonth() + 1, d: t.getUTCDate() }
}

/** 달을 옮기되 날은 그 달 마지막 날을 넘지 않게(1/31 → 2/28) */
export function addMonths(date: Ymd, months: number): Ymd {
  const index = date.y * 12 + (date.m - 1) + months
  const y = Math.floor(index / 12)
  const m = (index % 12) + 1
  return { y, m, d: Math.min(date.d, daysInMonth(y, m)) }
}

/** 연·월을 바꾸되 날은 그 달 마지막 날을 넘지 않게(2024-02-29 → 2025년이면 2/28) */
export function withYearMonth(date: Ymd, y: number, m: number): Ymd {
  return { y, m, d: Math.min(date.d, daysInMonth(y, m)) }
}

/** 연도 고르기 칸 — min~max(포함), 고른 해가 범위 밖이면 범위를 넓혀 넣는다 */
export function yearOptions(min: number, max: number, current: number): number[] {
  const lo = Math.min(min, current)
  const hi = Math.max(max, current)
  return Array.from({ length: hi - lo + 1 }, (_, i) => lo + i)
}

export function sameDay(a: Ymd | null, b: Ymd | null): boolean {
  return Boolean(a && b && a.y === b.y && a.m === b.m && a.d === b.d)
}

/** 달력 칸 — 그 달 1일이 든 주의 일요일부터 6주(42칸). 앞뒤 달 날짜는 inMonth=false */
export function monthGrid(y: number, m: number): { date: Ymd; inMonth: boolean }[] {
  const first = { y, m, d: 1 }
  const start = addDays(first, -weekday(first))
  return Array.from({ length: 42 }, (_, i) => {
    const date = addDays(start, i)
    return { date, inMonth: date.m === m && date.y === y }
  })
}

/** '2026. 5. 20. (수)' — short면 '5. 20. (수)' */
export function formatKoreanDate(date: Ymd, opts: { short?: boolean } = {}): string {
  const md = `${date.m}. ${date.d}. (${WEEKDAYS[weekday(date)]})`
  return opts.short ? md : `${date.y}. ${md}`
}

/** 브라우저 시간대가 아니라 한국 시간 기준 오늘 */
export function todayYmd(now: Date = new Date()): Ymd {
  const kst = new Date(now.getTime() + 9 * 3600 * 1000)
  return { y: kst.getUTCFullYear(), m: kst.getUTCMonth() + 1, d: kst.getUTCDate() }
}
