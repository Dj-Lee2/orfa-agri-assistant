import { describe, expect, test } from 'vitest'

import { buildWeeks, countByDate } from '../src/lib/diary-calendar.ts'

describe('영농 일지 기록 달력', () => {
  test('날짜별 기록 수를 센다(형식이 틀린 값은 버린다)', () => {
    expect(countByDate(['2026-10-01', '2026-10-01', '2026-09-30', 'x'])).toEqual({ '2026-10-01': 2, '2026-09-30': 1 })
  })

  test('오늘이 있는 주가 마지막 열이고, 앞날 칸은 비운다', () => {
    const today = new Date(2026, 9, 1) // 2026-10-01 목요일
    const weeks = buildWeeks(today, 3)
    expect(weeks).toHaveLength(3)
    weeks.forEach((w) => expect(w).toHaveLength(7))
    const last = weeks[2]
    expect(last[0]).toBe('2026-09-27') // 일요일 시작
    expect(last[4]).toBe('2026-10-01') // 오늘(목)
    expect(last[5]).toBeNull()
    expect(last[6]).toBeNull()
    expect(weeks[0][0]).toBe('2026-09-13')
  })
})
