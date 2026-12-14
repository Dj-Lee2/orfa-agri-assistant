import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { addDays, addMonths, daysInMonth, formatKoreanDate, monthGrid, parseIso, toIso, todayYmd, weekday, withYearMonth, yearOptions } from '../src/lib/date-picker'

describe('date-picker 날짜 계산', () => {
  it('ISO 문자열을 읽고 쓴다(없는 날은 null)', () => {
    expect(parseIso('2026-05-20')).toEqual({ y: 2026, m: 5, d: 20 })
    expect(parseIso('2026-02-30')).toBeNull()
    expect(parseIso('')).toBeNull()
    expect(toIso({ y: 2026, m: 5, d: 7 })).toBe('2026-05-07')
  })

  it('요일·달 길이·윤년', () => {
    expect(weekday({ y: 2026, m: 5, d: 20 })).toBe(3) // 수
    expect(daysInMonth(2028, 2)).toBe(29)
    expect(daysInMonth(2026, 2)).toBe(28)
  })

  it('하루·한 달 옮기기 — 달 끝은 그 달 마지막 날로', () => {
    expect(addDays({ y: 2026, m: 12, d: 31 }, 1)).toEqual({ y: 2027, m: 1, d: 1 })
    expect(addMonths({ y: 2026, m: 1, d: 31 }, 1)).toEqual({ y: 2026, m: 2, d: 28 })
    expect(addMonths({ y: 2026, m: 1, d: 15 }, -1)).toEqual({ y: 2025, m: 12, d: 15 })
  })

  it('달력은 늘 6주 42칸, 첫 칸은 일요일', () => {
    const grid = monthGrid(2026, 5)
    expect(grid).toHaveLength(42)
    expect(weekday(grid[0].date)).toBe(0)
    expect(grid.filter((c) => c.inMonth)).toHaveLength(31)
    expect(grid.find((c) => c.inMonth)?.date).toEqual({ y: 2026, m: 5, d: 1 })
  })

  it('연도·월 바로 고르기 — 날은 그 달 마지막 날을 넘지 않게', () => {
    expect(withYearMonth({ y: 2024, m: 2, d: 29 }, 2025, 2)).toEqual({ y: 2025, m: 2, d: 28 })
    expect(withYearMonth({ y: 2026, m: 3, d: 31 }, 2026, 4)).toEqual({ y: 2026, m: 4, d: 30 })
    expect(withYearMonth({ y: 2026, m: 3, d: 15 }, 1990, 11)).toEqual({ y: 1990, m: 11, d: 15 })
  })

  it('연도 칸은 범위 안 모든 해, 고른 해가 밖이면 넓힌다', () => {
    expect(yearOptions(1973, 2026, 2026)).toHaveLength(54)
    expect(yearOptions(1973, 2026, 2026)[0]).toBe(1973)
    expect(yearOptions(2000, 2010, 2015).at(-1)).toBe(2015)
  })

  it('한국어 표시와 한국 시간 오늘', () => {
    expect(formatKoreanDate({ y: 2026, m: 5, d: 20 })).toBe('2026. 5. 20. (수)')
    expect(formatKoreanDate({ y: 2026, m: 5, d: 20 }, { short: true })).toBe('5. 20. (수)')
    // UTC 10-02 16:00 = KST 10-03 01:00
    expect(todayYmd(new Date('2026-10-02T16:00:00Z'))).toEqual({ y: 2026, m: 10, d: 3 })
  })
})

describe('작기 캘린더 입력 — 브라우저 기본 달력 대신 사이트 달력', () => {
  const page = readFileSync(new URL('../src/components/dashboard/calendar/CalendarPage.tsx', import.meta.url), 'utf8')
  it('심는 날은 DatePicker, 기본 date 입력칸은 없다', () => {
    expect(page).toContain('<DatePicker')
    expect(page).not.toContain('type="date"')
  })
  it('작물·심는 날·시도·시군구가 한 카드 한 격자(PC 한 줄)', () => {
    expect(page).toMatch(/lg:grid-cols-4/)
    expect(page).toMatch(/<CalendarRegionSelect className="contents"/)
  })
  it('범례는 따로 카드가 아니라 작업 일정 머리에', () => {
    expect(page).not.toMatch(/aria-label="범례" className="rounded/)
    expect(page).toMatch(/<h2 id="cal-schedule-title"[\s\S]{0,200}<Legend/)
  })
})

describe('DatePicker 머리 — 연도·월 바로 고르기', () => {
  const src = readFileSync(new URL('../src/components/system/DatePicker.tsx', import.meta.url), 'utf8')
  it('머리의 연도·월이 단추이고 연도·월 칸이 있다', () => {
    expect(src).toContain('연도 고르기, ${focus.y}년')
    expect(src).toContain('월 고르기, ${focus.m}월')
    expect(src).toContain('role="listbox" aria-label="연도"')
  })
})
