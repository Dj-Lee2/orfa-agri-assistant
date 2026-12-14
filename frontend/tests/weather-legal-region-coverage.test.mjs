import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const weatherApi = readFileSync(new URL('../src/api/dashboard/weather.ts', import.meta.url), 'utf8')
const weatherPanel = readFileSync(new URL('../src/components/dashboard/WeatherPanel.tsx', import.meta.url), 'utf8')
const useWeather = readFileSync(new URL('../src/components/dashboard/weather/use-weather.ts', import.meta.url), 'utf8')
const farmRail = readFileSync(new URL('../src/components/farm/FarmRail.tsx', import.meta.url), 'utf8')
const forecastChoice = readFileSync(new URL('../src/components/dashboard/weather/ForecastAreaChoice.tsx', import.meta.url), 'utf8')
const farmStore = readFileSync(new URL('../src/lib/farm-store.ts', import.meta.url), 'utf8')
const profile = readFileSync(new URL('../src/lib/farm-profile.ts', import.meta.url), 'utf8')
const dashboardTypes = readFileSync(new URL('../src/types/dashboard.ts', import.meta.url), 'utf8')

test('weather API supports optional ri selection without sending grid identifiers', () => {
  assert.match(weatherApi, /ri\?: string/)
  assert.match(weatherApi, /forecastArea\?: string/)
  assert.match(weatherApi, /if \(opts\.ri\) sp\.set\('ri', opts\.ri\)/)
  assert.match(weatherApi, /sp\.set\('forecast_area', opts\.forecastArea\)/)
})

test('weather search keeps the ri level and the farm keeps it in its weather region', () => {
  // 지역 검색 후보(리 단위 포함)를 고르면 리까지 담긴 지역으로 조회한다
  assert.match(farmRail, /ri: i\.ri \?\? ''/)
  assert.match(farmStore, /ri: text\(v\.ri\)/)
  assert.match(farmStore, /export type FarmWeatherRegion = \{ sido: string; sigungu: string; dong: string; ri: string; forecastArea: string \}/)
  assert.match(useWeather, /pair\[0\]\.status === 'needs_location_choice'/)
  assert.match(weatherPanel, /const chooseArea = \(area: string\)/)
  assert.match(weatherPanel, /farms\.setWeather\(current\.id, next\)/)
})

test('region and farm profile types preserve ri while keeping three levels required', () => {
  assert.match(farmStore, /return region\.sido && region\.sigungu && region\.dong \? region : null/)
  assert.match(profile, /ri\?: string/)
  assert.match(profile, /forecastArea\?: string/)
  assert.match(profile, /ri: cleanText\(value\.ri\) \|\| undefined/)
  assert.match(profile, /forecastArea: cleanText\(value\.forecastArea\) \|\| undefined/)
  assert.match(dashboardTypes, /ri\?: string/)
  assert.match(dashboardTypes, /requested_label\?: string/)
  assert.match(dashboardTypes, /'needs_location_choice'/)
})

test('ambiguous legal regions require a human-readable forecast-area choice', () => {
  assert.match(forecastChoice, /예보 기준 위치를 골라주세요/)
  assert.match(forecastChoice, /농장이 속한 행정동이나 가장 가까운 지역/)
  assert.doesNotMatch(forecastChoice, /\bnx\b|\bny\b|법정동코드|행정동코드/)
  assert.match(weatherPanel, /선택한 \$\{data\.forecast_area\} 기준 예보/)
  assert.doesNotMatch(weatherPanel, /읍·면·동까지 선택하면 더 정확합니다/)
})
