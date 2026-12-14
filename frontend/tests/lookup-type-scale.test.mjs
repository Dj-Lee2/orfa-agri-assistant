import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
const welcome = readFileSync(new URL('../src/components/chat-thread/welcome.tsx', import.meta.url), 'utf8')
const weatherPage = readFileSync(new URL('../src/components/dashboard/WeatherPage.tsx', import.meta.url), 'utf8')
const soilPage = readFileSync(new URL('../src/components/dashboard/SoilPage.tsx', import.meta.url), 'utf8')
const farmRail = readFileSync(new URL('../src/components/farm/FarmRail.tsx', import.meta.url), 'utf8')
const weatherParts = readFileSync(new URL('../src/components/dashboard/weather/WeatherParts.tsx', import.meta.url), 'utf8')
const soilParts = readFileSync(new URL('../src/components/dashboard/soil/SoilParts.tsx', import.meta.url), 'utf8')

test('lookup screens share the ORFA UI shell and the farm rail layout', () => {
  // 기상·토양은 같은 틀(.orfa-ui 본문 + 오른쪽 내 농장) — 화면 이름은 사이드바가 보여 주고 본문 h1은 화면 읽기용
  assert.match(farmRail, /className="orfa-ui orfa-ui--wide"/)
  assert.match(weatherPage, /<h1 className="sr-only">기상 조회<\/h1>/)
  assert.match(soilPage, /<h1 className="sr-only">토양 검정<\/h1>/)
  assert.match(weatherPage + soilPage, /FarmRailLayout|WeatherPanel/)
  assert.match(soilPage, /<FarmRailLayout/)
  // 옛 화면 틀(.orfa-page-shell)은 어떤 화면도 쓰지 않아 규칙째 지웠다 — 다시 생기지 않게.
  assert.doesNotMatch(styles, /\.orfa-page-shell\b[^\n]*\{/)
  assert.match(styles, /\.orfa-ui \{[\s\S]*--orfa-feature-body-size: 1\.0625rem;/)
})

test('lookup result hero values use named scale classes instead of oversized literal sizes', () => {
  // 대표 숫자(24시간 비·최대 바람·지번)는 text-title 단계, 측정값은 text-heading — text-[Npx] 직접 쓰기 없음
  assert.match(weatherParts, /text-title text-foreground tabular-nums/)
  assert.match(soilParts, /text-title text-foreground tabular-nums/)
  assert.match(soilParts, /text-heading text-foreground/)
  assert.doesNotMatch(weatherParts + soilParts + farmRail, /text-\[\d+px\]/)
})

test('chat home is a greeting and the composer only — no shortcut chips to other screens', () => {
  // 글자 크기는 rem(26px = 1.625rem, 28px = 1.75rem, 25px = 1.5625rem) — 기본 글자 크기를 키우면 같이 커진다
  assert.match(welcome, /text-\[1\.625rem\]/)
  assert.match(welcome, /md:text-\[1\.75rem\]/)
  assert.doesNotMatch(welcome, /text-\[clamp/)
  assert.match(welcome, /text-\[1\.5625rem\]/)
  // 휴대폰 인사말은 가운데 정렬(2026-11)
  assert.match(welcome, /className="text-center font-heading text-\[1\.5625rem\]/)
  assert.doesNotMatch(welcome, /QUICK_ACTIONS|<Link\b|빠른 조회/)
})
