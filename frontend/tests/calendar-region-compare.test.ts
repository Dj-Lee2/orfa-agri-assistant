import { describe, expect, it } from 'vitest'
import { compareRegionSchedules, formatDiffDays } from '../src/lib/calendar-region'
import type { CalendarItem, CalendarScheduleResponse } from '../src/types/calendar'

// [지역 바꿔보기] 반증 패널 핵심 계약 (BRIEF D4):
// "N건 중 M건은 지역을 바꿔도 같습니다"의 M 은 하드코딩이 아니라 두 지역 응답의
// 실제 날짜 비교로 산출된다. input(내가 정한 날)·offset(심는 날 오프셋)은 지역 무관,
// gdd(적산온도)만 지역에 따라 달라진다.

function item(partial: Partial<CalendarItem> & Pick<CalendarItem, 'type' | 'name' | 'basis' | 'date'>): CalendarItem {
  return {
    ranged: false,
    doy_raw: [1],
    date_end: null,
    year_offset: 0,
    basis_detail: '',
    text: '',
    ...partial,
  }
}

function response(schedules: CalendarItem[]): CalendarScheduleResponse {
  return {
    meta: {
      crop_key: 'middleMatureRice',
      crop_name: '벼 (중생종)',
      crop_color: null,
      start_date: '2026-05-25',
      start_label: '이앙',
      season_end_date: '2026-10-20',
      counts: { total: schedules.length, gdd: 0, offset: 0, input: 0 },
      weather: { status: 'normals_station', label: 'x', period: '1991-2020', source: 'x', station: null, resolution: 'x' },
      region: { enabled: true, applied: true },
      engine: { base_temperature: 7, growth_gdd: [2500, 2600], gdd_method: 'm3', upper_limit: 40 },
    },
    schedules,
    events: [],
    water_level: [],
    hidden: [],
    notices: [],
  }
}

describe('compareRegionSchedules', () => {
  it('M(동일 건수)을 실제 날짜 비교로 산출한다 — offset·input 동일, gdd 상이', () => {
    // 정읍(A): 이앙 5/25 · 파종 4/30 · 수확 10/5
    const a = response([
      item({ type: 'transplant', name: '이앙', basis: 'input', date: '2026-05-25' }),
      item({ type: 'seeding', name: '파종', basis: 'offset', date: '2026-04-30' }),
      item({ type: 'harvest', name: '수확', basis: 'gdd', date: '2026-10-05' }),
    ])
    // 철원(B): 이앙 5/25(동일) · 파종 4/30(동일) · 수확 10/19(+14일)
    const b = response([
      item({ type: 'transplant', name: '이앙', basis: 'input', date: '2026-05-25' }),
      item({ type: 'seeding', name: '파종', basis: 'offset', date: '2026-04-30' }),
      item({ type: 'harvest', name: '수확', basis: 'gdd', date: '2026-10-19' }),
    ])
    const result = compareRegionSchedules(a, b)
    expect(result.total).toBe(3)
    expect(result.sameCount).toBe(2) // 이앙(input)·파종(offset)만 동일
    expect(result.sentence).toContain('3건 중 2건은 지역을 바꿔도 같습니다')

    const harvest = result.rows.find((r) => r.name === '수확')!
    expect(harvest.diffDays).toBe(14) // B − A = 10/19 − 10/5
    expect(harvest.same).toBe(false)
    const seeding = result.rows.find((r) => r.name === '파종')!
    expect(seeding.diffDays).toBe(0)
    expect(seeding.same).toBe(true)
    const transplant = result.rows.find((r) => r.name === '이앙')!
    expect(transplant.same).toBe(true) // input 은 정의상 동일
    expect(transplant.diffDays).toBeNull()
  })

  it('빠른 지역이 더 이른 날짜면 차이가 음수로 나온다', () => {
    const a = response([item({ type: 'harvest', name: '수확', basis: 'gdd', date: '2026-10-19' })])
    const b = response([item({ type: 'harvest', name: '수확', basis: 'gdd', date: '2026-10-05' })])
    const result = compareRegionSchedules(a, b)
    expect(result.rows[0].diffDays).toBe(-14)
    expect(result.sameCount).toBe(0)
  })
})

describe('formatDiffDays', () => {
  it('부호·단위·특수 케이스를 표기한다', () => {
    expect(formatDiffDays(11, 'gdd')).toBe('+11일')
    expect(formatDiffDays(-3, 'gdd')).toBe('−3일')
    expect(formatDiffDays(0, 'offset')).toBe('0일')
    expect(formatDiffDays(null, 'input')).toBe('내가 정한 날')
    expect(formatDiffDays(null, 'gdd')).toBe('-')
  })
})
