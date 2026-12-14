import { describe, expect, it } from 'vitest'
import {
  buildFieldOccupancySentence,
  buildTodayInfo,
  daysBetween,
  formatCalendarDate,
  formatCalendarRange,
} from '../src/lib/calendar-format'
import type { CalendarScheduleResponse } from '../src/types/calendar'

function makeData(overrides: Partial<CalendarScheduleResponse> = {}): CalendarScheduleResponse {
  return {
    meta: {
      crop_key: 'middleMatureRice',
      crop_name: '중생종 벼',
      crop_color: '#d77c29',
      start_date: '2026-05-25',
      start_label: '이앙',
      season_end_date: '2026-10-12',
      counts: { total: 6, gdd: 2, offset: 3, input: 1 },
      weather: {
        status: 'normals_national',
        label: '전국 대표 평년(1991–2020) 단일 곡선',
        period: '1991-2020',
        source: '기상청 지상(ASOS) 관측 기반 전국 8지점 평균 평년(1991–2020)',
        station: null,
        resolution: '전국 단일',
      },
      region: { enabled: false, reason: '' },
      engine: { base_temperature: 7, growth_gdd: [2500, 2600], gdd_method: 'm3', upper_limit: 40 },
    },
    schedules: [
      {
        type: 'transplant', name: '이앙', ranged: false, doy_raw: [145],
        date: '2026-05-25', date_end: null, year_offset: 0,
        basis: 'input', basis_detail: '내가 정한 날', text: '',
      },
      {
        type: 'harvest', name: '수확', ranged: true, doy_raw: [278, 285],
        date: '2026-10-05', date_end: '2026-10-12', year_offset: 0,
        basis: 'gdd', basis_detail: '적산온도 2500~2600℃ 도달', text: '',
      },
    ],
    events: [
      {
        type: 'growth_range', name: '재배기간', ranged: true, doy_raw: [145, 278],
        date: '2026-05-25', date_end: '2026-10-05', year_offset: 0,
        basis: 'gdd', basis_detail: '', text: '',
      },
    ],
    water_level: [
      {
        stage: 7, name: '출수기', date: '2026-08-12', date_end: '2026-08-22',
        year_offset: 0, depth_cm: 8, basis: 'gdd', basis_detail: '',
      },
    ],
    hidden: [],
    notices: [],
    ...overrides,
  }
}

describe('calendar-format', () => {
  it('같은 해는 M/D, 해 넘김은 전체 날짜로 표기한다', () => {
    expect(formatCalendarDate('2026-05-25', 0)).toBe('5/25')
    expect(formatCalendarDate('2027-06-16', 1)).toBe('2027-06-16')
  })

  it('레인지 표기와 단일 날짜 표기를 구분한다', () => {
    expect(formatCalendarRange({ date: '2026-10-05', date_end: '2026-10-12', year_offset: 0 })).toBe('10/5~10/12')
    expect(formatCalendarRange({ date: '2026-04-30', date_end: null, year_offset: 0 })).toBe('4/30')
    expect(formatCalendarRange({ date: '2026-04-30', date_end: '2026-04-30', year_offset: 0 })).toBe('4/30')
    // 심은 해 다음 해는 '이듬해' — 2027-08-04~2027-08-10처럼 칸을 넘는 긴 표기를 쓰지 않는다
    expect(formatCalendarRange({ date: '2027-08-04', date_end: '2027-08-10', year_offset: 1 })).toBe('이듬해 8/4~8/10')
    expect(formatCalendarRange({ date: '2027-01-04', date_end: null, year_offset: 1 })).toBe('이듬해 1/4')
    expect(formatCalendarRange({ date: '2026-12-18', date_end: '2027-01-02', year_offset: 0 })).toBe('12/18~이듬해 1/2')
  })

  it('daysBetween 은 달력일 차이를 돌려준다', () => {
    expect(daysBetween('2026-05-25', '2026-08-12')).toBe(79)
    expect(daysBetween('2026-08-12', '2026-10-05')).toBe(54)
  })

  it('오늘 카드: 심은 후 일수·현재 단계·다음 작업 D-day (분모 없음)', () => {
    const info = buildTodayInfo(makeData(), '2026-08-12')
    expect(info.daysSinceStart).toBe(79)
    expect(info.currentStage?.name).toBe('출수기')
    expect(info.nextItem?.name).toBe('수확')
    expect(info.nextDday).toBe(54)
    // 진행률 분모 금지(§7-6): 반환 필드에 총 기간·퍼센트류가 없어야 한다
    expect(Object.keys(info)).toEqual(['daysSinceStart', 'currentStage', 'nextItem', 'nextDday', 'inSeason'])
  })

  it('해 넘김 작물만 밭 점유 문장을 만든다', () => {
    expect(buildFieldOccupancySentence(makeData())).toBeNull()
    const garlic = makeData({
      events: [
        {
          type: 'growth_range', name: '재배기간', ranged: true, doy_raw: [269, 533],
          date: '2026-09-26', date_end: '2027-06-16', year_offset: 0,
          basis: 'gdd', basis_detail: '', text: '',
        },
      ],
    })
    expect(buildFieldOccupancySentence(garlic)).toBe('이 밭은 9/26부터 이듬해 6/16까지 263일 동안 묶입니다.')
  })
})
