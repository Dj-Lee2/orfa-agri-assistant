import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const parts = readFileSync(new URL('../src/components/dashboard/weather/WeatherParts.tsx', import.meta.url), 'utf8')
const timeline = readFileSync(new URL('../src/lib/weather-timeline.ts', import.meta.url), 'utf8')
const types = readFileSync(new URL('../src/types/dashboard.ts', import.meta.url), 'utf8')
const globalCss = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')

test('hourly rain and wind bars share one scale per list and mark the spray wind limit', () => {
  // 접힌 12시간만 보여도 눈금은 전체 시간(allSlots) 기준 — 펼쳤을 때 막대 길이가 바뀌지 않게
  assert.match(parts, /const maxRain = Math\.max\(4, \.\.\.allSlots\.map/)
  assert.match(parts, /const maxWind = Math\.max\(PREFERRED_SPRAY_WIND_MAX_MS \+ 1/)
  assert.match(parts, /left: `\$\{\(PREFERRED_SPRAY_WIND_MAX_MS \/ maxWind\) \* 100\}%`/)
})

test('rain colors come from theme tokens, not literal hex', () => {
  assert.match(globalCss, /--orfa-rain: #1d4ed8;/)
  assert.match(globalCss, /--orfa-rain-soft: #7fb8f9;/)
  assert.match(parts, /bg-rain-soft/)
  assert.doesNotMatch(parts, /#[0-9a-fA-F]{6}\b/)
})

test('all-dry next 24 hours says 없음 instead of 0mm', () => {
  assert.match(timeline, /if \(m\.valueMm === 0 && sum\.precipitationTypeSignalCount === 0\) return '없음'/)
})

test('range and missing precipitation use structured fields instead of numeric regex stripping', () => {
  assert.match(types, /export interface PrecipitationMeasurement/)
  assert.match(types, /pcp_measurement\?: PrecipitationMeasurement/)
  assert.match(types, /rain1h_measurement\?: PrecipitationMeasurement/)
  assert.match(timeline, /parseRainMeasurement\(item\.rain1h_measurement \?\? item\.rain1h\)/)
  assert.match(timeline, /parseRainMeasurement\(slot\.pcp_measurement \?\? slot\.pcp_label \?\? slot\.pcp\)/)
  assert.doesNotMatch(timeline, /\.replace\(\/\[\^0-9\.\]\//)
})

test('extended forecast days never read qualitative rain/wind codes as numbers', () => {
  // 단기예보 연장일의 PCP·WSD는 정도(1·2·3) — '1'을 1mm·1m/s로 읽지 않는다
  assert.match(timeline, /const wind = extended \? null : parseWeatherNumber\(slot\.wsd\)/)
  assert.match(timeline, /const rainMm = extended \? null : rain\.valueMm/)
})

test('hour list switches to a stacked layout by its own width (both sidebars can be open)', () => {
  assert.match(globalCss, /#root\s*\{[\s\S]*width:\s*100%;/)
  assert.doesNotMatch(globalCss, /#root\s*\{[\s\S]{0,160}width:\s*100vw;/)
  assert.match(parts, /data-testid="weather-hour-list"/)
  assert.match(parts, /const narrow = width > 0 && width < 600/)
})
