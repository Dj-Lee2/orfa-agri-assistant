import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'vitest'

// ORFA UI 계약 — docs/DESIGN.md §5. 새 체계로 옮긴 화면이 다시 제각각이 되지 않게 소스로 강제한다.
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const systemDir = new URL('../src/components/system/', import.meta.url)
const systemFiles = readdirSync(systemDir).filter((name) => /\.tsx?$/.test(name))
const system = Object.fromEntries(systemFiles.map((name) => [name, read(`../src/components/system/${name}`)]))
const styles = read('../src/index.css')

// 새 체계로 옮긴 화면 — 옮길 때마다 여기에 더한다.
const MIGRATED = [
  '../src/components/dashboard/WeatherPage.tsx',
  '../src/components/dashboard/WeatherPanel.tsx',
  '../src/components/dashboard/weather/WeatherParts.tsx',
  '../src/components/dashboard/weather/AgriObservation.tsx',
  '../src/components/dashboard/weather/WeatherSourceNote.tsx',
  '../src/components/dashboard/weather/WeatherWarningBanner.tsx',
  '../src/components/dashboard/weather/ForecastAreaChoice.tsx',
  '../src/components/dashboard/SoilPage.tsx',
  '../src/components/dashboard/soil/SoilParts.tsx',
  '../src/components/farm/FarmRail.tsx',
  '../src/components/dashboard/FertilizerPage.tsx',
  '../src/components/dashboard/fertilizer/FertilizerFlow.tsx',
  '../src/components/dashboard/fertilizer/FlowCanvas.tsx',
]

test('글자 단계 6개가 테마 토큰으로 있다', () => {
  for (const step of ['display', 'title', 'heading', 'subheading', 'body', 'label']) {
    assert.match(styles, new RegExp(`--text-${step}:`), step)
  }
})

test('부품은 글자 단계·색 토큰만 쓴다(px 글자 크기·hex 색 없음)', () => {
  for (const [name, src] of Object.entries(system)) {
    assert.doesNotMatch(src, /text-\[\d+px\]/, `${name}: text-[Npx]`)
    assert.doesNotMatch(src, /#[0-9a-fA-F]{6}\b/, `${name}: hex color`)
  }
})

test('상태는 네 단계, 노랑·빨강은 주의·위험에서만', () => {
  const tone = system['tone.ts']
  assert.match(tone, /export type Tone = 'neutral' \| 'info' \| 'caution' \| 'danger'/)
  const badge = tone.slice(tone.indexOf('TONE_BADGE'), tone.indexOf('TONE_ACCENT'))
  assert.doesNotMatch(badge.split('caution:')[0], /caution|danger/)
})

test('카드는 한 겹 — 카드 부품 안에 카드 부품을 넣지 않는다', () => {
  for (const rel of MIGRATED) {
    const src = read(rel)
    assert.doesNotMatch(src, /<Card[^>]*>\s*<Card/, `${rel}: nested Card`)
  }
})

test('옮긴 화면은 글자 크기를 직접 적지 않고 옛 기상 부품을 쓰지 않는다', () => {
  for (const rel of MIGRATED) {
    const src = read(rel)
    assert.doesNotMatch(src, /text-\[\d+px\]/, `${rel}: text-[Npx]`)
    assert.doesNotMatch(src, /toneStyles|skyLabel|MiniMetric|TodayOverview|ShortTermOutlook|SourceSummaryCard/, `${rel}: legacy weather part`)
  }
})

test('화면당 주 단추(검정)는 하나 — 기상·토양 결과 영역', () => {
  for (const files of [
    ['../src/components/dashboard/WeatherPanel.tsx', '../src/components/dashboard/weather/WeatherParts.tsx'],
    ['../src/components/dashboard/SoilPage.tsx', '../src/components/dashboard/soil/SoilParts.tsx'],
  ]) {
    const primary = files.map(read).join('').match(/variant="primary"/g) ?? []
    // 오류 상태의 '다시 불러오기' 하나만(결과 화면에는 없음)
    assert.ok(primary.length <= 1, `${files[0]} primary buttons: ${primary.length}`)
  }
})

test('기상: 오늘 요약 바로 아래 시간대별 비·바람, 판단은 이유·기준과 함께, 10일 예보·관측은 보조, 출처는 한 줄', () => {
  const panel = read('../src/components/dashboard/WeatherPanel.tsx')
  const parts = read('../src/components/dashboard/weather/WeatherParts.tsx')
  const order = ['<Next24Summary', '<DayTabs', '<HourList', '<JudgementPanel', 'aria-label="보조 정보"', '<WeatherSourceNote data={view.data} />']
  const at = order.map((needle) => panel.indexOf(needle))
  assert.ok(at.every((i) => i > 0), `missing: ${order.filter((_, k) => at[k] < 0)}`)
  assert.deepEqual([...at].sort((a, b) => a - b), at, '요약 → 시간대 → 판단 → 보조 → 출처 순서')
  assert.match(panel, /options=\{\[\{ value: 'outlook', label: '10일 예보' \}, \{ value: 'past', label: '지난 7일 관측' \}\]\}/)
  assert.match(parts, /판단 이유[\s\S]*할 일[\s\S]*방제 가능 시간[\s\S]*기준[\s\S]*근거/)
  assert.match(parts, /WEATHER_ADVISORY_RULE_NOTES/)
  assert.match(parts, /advisoryTone\(guide\.tone\)/)
})

test('토양: 내 필지 목록(지번·검정일·토지이용) → 측정값·단위·적정 범위, 지역 평균·점수·이력은 펼칠 때만', () => {
  const page = read('../src/components/dashboard/SoilPage.tsx')
  const parts = read('../src/components/dashboard/soil/SoilParts.tsx')
  assert.match(parts, /<nav aria-label="필지 목록"/)
  assert.match(parts, /\{p\.lot\}[\s\S]*formatSoilExamDate\(p\.exam_day\)[\s\S]*\{p\.exam_type \|\| '–'\}/)
  assert.match(parts, /<caption className="sr-only">측정값·단위·적정 범위<\/caption>/)
  assert.match(parts, /soilRangeText\(m\)/)
  assert.match(parts, /m\.unit \?/)
  assert.match(parts, /label: '과거 이력'[\s\S]*label: 'ORFA 점수'[\s\S]*label: '지역 평균'/)
  assert.match(parts, /\{tab \? \(/, '세 가지는 단추를 눌러야 펼쳐진다')
  assert.match(parts, /개별 필지 결과가 아닙니다/)
  // 지역 평균은 결과 맨 위 카드로 내 필지보다 먼저 나오지 않는다
  assert.doesNotMatch(page, /SoilScoreCard|summary\.avg_score/)
})
