import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// 작기 캘린더 불필요한 설명 문장 정리(2026-11 형님 지시) — 다시 들어오지 않게 막는다.
// 유지: 유기농 물관리 고지(§4-1(f) 삭제 불가), 드래그 안내 + '좋은 날 판단 안 함' 안전장치(§F-4), 지원 범위 한 줄(sparse notice), 출처 줄.
const ROOT = join(__dirname, '..', 'src')
const files = [
  ...readdirSync(join(ROOT, 'components', 'dashboard', 'calendar')).map((n) => join(ROOT, 'components', 'dashboard', 'calendar', n)),
  join(ROOT, 'lib', 'calendar-format.ts'),
  join(ROOT, 'lib', 'calendar-timeline.ts'),
]
const REMOVED = [
  '무엇을 하는 중',
  '벼에서만 나옵니다',
  '적산온도 대신 품종별',
  '지역(기온에만 반영)을 고르면',
  '여러분 밭·표고·하우스',
  '심는 날부터 어제까지는 기상청',
  '평년 기온만으로 계산합니다',
  '그 날까지 쌓인 기온이 어느 자료까지',
  '건만 기온 자료를 따라 움직입니다',
  '이 일정이 모두 지난 뒤',
  '비교할 지역을 고르면',
  '강수·누수·용수 사정은',
  '수확까지의 작업 일정을 그려 드립니다',
]

describe('작기 캘린더 설명 문장 정리', () => {
  it.each(REMOVED)('"%s" 문장이 화면 소스에 없다', (phrase) => {
    for (const f of files) expect(readFileSync(f, 'utf8').includes(phrase), f).toBe(false)
  })
  it('유기농 물관리 고지는 남아 있다(삭제 불가)', () => {
    const water = readFileSync(join(ROOT, 'components', 'dashboard', 'calendar', 'CalendarWaterSection.tsx'), 'utf8')
    expect(water).toContain('유기농으로 재배하신다면 이 표를 그대로 따르지 마십시오')
  })
})
