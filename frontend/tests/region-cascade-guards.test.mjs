import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const useWeather = readFileSync(new URL('../src/components/dashboard/weather/use-weather.ts', import.meta.url), 'utf8')
const soilPage = readFileSync(new URL('../src/components/dashboard/SoilPage.tsx', import.meta.url), 'utf8')
const farmRail = readFileSync(new URL('../src/components/farm/FarmRail.tsx', import.meta.url), 'utf8')
const fertilizerFlow = readFileSync(new URL('../src/components/dashboard/fertilizer/use-fertilizer-flow.ts', import.meta.url), 'utf8')

test('weather·soil lookups and region search drop stale responses with cancellation guards', () => {
  // 농장을 빨리 바꿔도 앞 지역 응답이 뒤 지역 화면을 덮지 않는다
  assert.match(useWeather, /let cancelled = false[\s\S]*fetchCached\(region, reload > 0\)[\s\S]*if \(!cancelled\) setState/)
  assert.match(useWeather, /state\.key === key/)
  assert.match(soilPage, /let cancelled = false[\s\S]*fetchSoilScore\(region\.code, \{ fetchAll: true \}\)[\s\S]*if \(cancelled\) return/)
  assert.match(soilPage, /state\.code !== region\.code/)
  assert.match(farmRail, /let cancelled = false[\s\S]*fetchWeatherSearch\(q\)[\s\S]*if \(!cancelled\) setState/)
})

test('fertilizer flow lookups drop stale responses (필지·작물·처방을 빨리 바꿔도 앞 응답이 덮지 않는다)', () => {
  assert.match(fertilizerFlow, /let cancelled = false[\s\S]*fetchSoilScore\(region\.code, \{ fetchAll: true \}\)[\s\S]*if \(cancelled\) return/)
  assert.match(fertilizerFlow, /let cancelled = false[\s\S]*fetchCropList\(''[\s\S]*if \(!cancelled\) setState/)
  assert.match(fertilizerFlow, /let cancelled = false[\s\S]*fetchFertilizerPrescription\(params\)[\s\S]*if \(cancelled\) return/)
  // 열쇠가 같은 응답만 쓴다
  assert.equal(fertilizerFlow.split('state.key !== key').length - 1, 2)
  assert.match(fertilizerFlow, /state\.q !== q/)
})
