import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// 금칙어 CI 린트 (docs/03 §4-1(c)) — 작기 캘린더 화면 문자열 전체에서 차단.
// "적기·최적·권장·추천·알맞은 시기·맞춤·~하세요"가 UI 소스(주석 포함)에 들어오면
// 이 화면의 설계 원칙("심는 날을 정해주지 않는다")이 무너진다. 결과 문장은 전부
// 조건절로 쓴다: "5월 25일에 이앙하면" (O) / "이앙 適期는" (X).

const FORBIDDEN = ['적기', '최적', '권장', '추천', '알맞은 시기', '맞춤', '하세요']

const ROOT = join(__dirname, '..', 'src')

const CALENDAR_SOURCES = [
  ...readdirSync(join(ROOT, 'components', 'dashboard', 'calendar')).map((name) =>
    join(ROOT, 'components', 'dashboard', 'calendar', name),
  ),
  join(ROOT, 'lib', 'calendar-format.ts'),
  join(ROOT, 'lib', 'calendar-badge-copy.ts'),
  join(ROOT, 'lib', 'calendar-region.ts'),
  join(ROOT, 'lib', 'calendar-gantt.ts'),
  join(ROOT, 'lib', 'calendar-timeline.ts'),
  join(ROOT, 'lib', 'use-calendar-enabled.ts'),
  join(ROOT, 'api', 'dashboard', 'calendar.ts'),
  join(ROOT, 'types', 'calendar.ts'),
]

describe('작기 캘린더 금칙어 강제', () => {
  it.each(CALENDAR_SOURCES)('%s 에 금칙어가 없다', (file) => {
    const text = readFileSync(file, 'utf-8')
    for (const word of FORBIDDEN) {
      expect(text.includes(word), `${file} 에 금칙어 "${word}" 발견`).toBe(false)
    }
  })

  it('캘린더 소스 파일 목록이 비어 있지 않다', () => {
    expect(CALENDAR_SOURCES.length).toBeGreaterThanOrEqual(8)
  })

  // §F-4 드래그 안내 문구가 실제로 서빙되는 소스(타임라인·lib)에 들어 있고, 두 번째 문장
  // (안전장치)이 포함돼 있으며, 위 금칙어 스캔 대상에도 들어 있다(§C-6(d)·§F-5(e)).
  it('타임라인 드래그 문구(F-4)가 존재하고 안전장치 문장을 포함한다', () => {
    const timeline = readFileSync(join(ROOT, 'components', 'dashboard', 'calendar', 'CalendarTimeline.tsx'), 'utf-8')
    const ganttLib = readFileSync(join(ROOT, 'lib', 'calendar-gantt.ts'), 'utf-8')
    expect(ganttLib).toContain('잡고 좌우로 끌어')
    expect(ganttLib).toContain('이 화면은 어느 날이 좋은지 판단하지 않습니다')
    expect(timeline).toContain('GANTT_DRAG_CAPTION')
    expect(CALENDAR_SOURCES.some((f) => f.endsWith('calendar-gantt.ts'))).toBe(true)
    expect(CALENDAR_SOURCES.some((f) => f.endsWith('calendar-timeline.ts'))).toBe(true)
  })
})
