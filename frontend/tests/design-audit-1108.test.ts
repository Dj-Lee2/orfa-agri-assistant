import { describe, expect, it } from 'vitest'
import { layoutTimeTicks } from '../src/lib/env-map'
import { previewText } from '../src/components/common/sections'
import { addDaysToDate, defaultPlantingDate, schedulePassed, todayInputValue } from '../src/lib/fertilizer-calculations'
import { calendarRegionFromFarm } from '../src/lib/calendar-memory'

// 2026-11 디자인 점검에서 고친 것 — 다시 깨지지 않게 순수 계산만 묶어 둔다.

function hours(start: string, count: number) {
  const out: string[] = []
  const t0 = new Date(`${start}:00+09:00`).getTime()
  for (let i = 0; i < count; i += 1) {
    const d = new Date(t0 + i * 3600_000 + 9 * 3600_000)
    out.push(`${d.toISOString().slice(0, 13)}:00`)
  }
  return out
}

describe('지도 시간 막대 날짜 눈금', () => {
  it('첫 칸에도 날짜를 달고, 좁으면 겹치는 눈금을 건너뛰고, 끝 눈금은 막대 안쪽으로 붙인다', () => {
    const times = hours('2026-11-08T09:00', 100)
    const wide = layoutTimeTicks(times, 780)
    expect(wide[0]).toMatchObject({ i: 0, align: 'start' })
    expect(wide.map((t) => t.label)).toContain('11.9(월)')
    // 글자 상자(66px)가 서로 12px 이상 떨어져야 한다 — 끝 눈금은 오른쪽으로 붙인 자리로 잰다
    const boxes = (ticks: ReturnType<typeof layoutTimeTicks>, w: number) => ticks.map((t) => {
      const x = (t.i / (times.length - 1)) * w
      const left = t.align === 'start' ? x : t.align === 'end' ? x - 66 : x - 33
      return [left, left + 66]
    })
    const wb = boxes(wide, 780)
    wb.slice(1).forEach(([l], k) => expect(l - wb[k][1]).toBeGreaterThanOrEqual(12))
    wb.forEach(([l, r]) => { expect(l).toBeGreaterThanOrEqual(0); expect(r).toBeLessThanOrEqual(780) })
    const narrow = layoutTimeTicks(times, 300)
    const nb = boxes(narrow, 300)
    nb.slice(1).forEach(([l], k) => expect(l - nb[k][1]).toBeGreaterThanOrEqual(12))
    expect(narrow.length).toBeLessThan(wide.length)
  })
  it('마지막 날 자정이 막대 끝 가까이면 오른쪽에 붙인다', () => {
    const times = hours('2026-11-08T01:00', 48)
    const ticks = layoutTimeTicks(times, 600)
    const last = ticks.at(-1)!
    expect(last.label).toBe('11.10(화)')
    expect(last.align).toBe('end')
  })
  it('폭을 아직 모르면 눈금을 그리지 않는다', () => {
    expect(layoutTimeTicks(hours('2026-11-08T09:00', 10), 0)).toEqual([])
  })
})

describe('목록 미리보기 글', () => {
  it('줄 전체가 [ 원산지] 같은 표식인 줄과 ▶ 머리 기호를 뺀다', () => {
    expect(previewText('[ 원산지]\n고추의 원산지는 남아메리카\n▶ 재배 현황\n전국')).toBe('고추의 원산지는 남아메리카 재배 현황 전국')
  })
  it('본문 중간 대괄호는 그대로 둔다', () => {
    expect(previewText('무 (식물) [radish] 십자화과')).toBe('무 (식물) [radish] 십자화과')
  })
})

describe('비료 처방 시기', () => {
  it('심는 날을 고르지 않으면 3주 뒤를 기준으로 — 퇴비 섞기(심기 3~2주 전)가 지난 날이 되지 않는다', () => {
    const start = defaultPlantingDate()
    expect(start).toBe(addDaysToDate(todayInputValue(), 21))
    expect(schedulePassed(start, -14)).toBe(false)
  })
  it('끝난 일정 칸은 지남으로 본다', () => {
    expect(schedulePassed('2026-03-01', -14, '2026-11-08')).toBe(true)
    expect(schedulePassed('2026-12-01', 28, '2026-11-08')).toBe(false)
  })
})

describe('2026-11 UX 점검 반영', () => {
  it('미리보기 글은 낱말 가운데가 아니라 빈칸에서 끊고 …을 붙인다', () => {
    const text = '노균병은 배추뿐만 아니라 각 종 과수 밭작물 채소 등에 넓게 발생하며 잎 뒷면에 흰 곰팡이가 피고 앞면은 황갈색으로 변한다 '.repeat(3)
    const out = previewText(text, 60)
    expect(out.endsWith('…')).toBe(true)
    expect(out.length).toBeLessThanOrEqual(61)
    expect(text.startsWith(out.slice(0, -1))).toBe(true)
    expect(text.charAt(out.length - 1)).toBe(' ')
  })
  it('내 농장(토양 법정동)에서 캘린더 시군구 지역을 만든다', () => {
    const farm = { id: 'a', name: '회곡리', soil: { code: '4182033027', label: '경기도 가평군 설악면 회곡리' }, weather: null, lots: [] } as never
    expect(calendarRegionFromFarm(farm)).toEqual({ code: '4182000000', sido: '경기도', sigungu: '가평군' })
    expect(calendarRegionFromFarm(null)).toBeNull()
  })
})
