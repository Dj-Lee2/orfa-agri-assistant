import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'vitest'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

// 2026-10: 기상·토양은 지역 카드 대신 오른쪽 '내 농장' + 지역 검색(components/farm)으로 옮겼다.
// 비료 처방(노드 흐름)도 같은 지역 검색(RegionSearch)과 내 농장을 쓴다 — 옛 지역 카드(RegionSelectShell·AddressSelector)는 없앴다.
const soilPage = read('../src/components/dashboard/SoilPage.tsx')
const fertilizerFlow = read('../src/components/dashboard/fertilizer/FertilizerFlow.tsx')
const weatherPanel = read('../src/components/dashboard/WeatherPanel.tsx')
const farmRail = read('../src/components/farm/FarmRail.tsx')

// ① 비료 처방: 필지 노드가 기상·토양과 같은 지역 검색(리·리 없는 동)과 내 농장을 쓰고, 지번으로 필지를 고른다.
test('fertilizer parcel node uses the shared region search and my farms', () => {
  assert.match(fertilizerFlow, /<RegionSearch<FarmSoilRegion>\s+kind="soil"/)
  assert.match(fertilizerFlow, /aria-label="내 농장"/)
  assert.match(fertilizerFlow, /findLots\(parcels\.parcels, lotQuery\)/)
  assert.match(fertilizerFlow, /aria-label="토양검정 필지"/)
  // 내 농장에 담은 필지(없으면 하나뿐인 필지)를 먼저 고른다
  assert.match(fertilizerFlow, /farm\.lots\.includes\(p\.lot\)/)
  for (const gone of ['RegionSelectShell', 'AddressSelector', 'RegionFieldSection']) {
    assert.ok(!existsSync(new URL(`../src/components/dashboard/${gone === 'RegionFieldSection' ? 'fertilizer/' : ''}${gone}.tsx`, import.meta.url)), `${gone} removed`)
    assert.doesNotMatch(fertilizerFlow, new RegExp(gone))
  }
})

// ② 기상·토양: 지역은 '내 농장'(오른쪽)과 지역 검색 하나로 고른다 — 검색 후보를 누르면 바로 그 지역.
test('weather and soil pick regions from the farm rail and one search box', () => {
  for (const [name, src] of [['weather', weatherPanel], ['soil', soilPage]]) {
    assert.match(src, /<FarmRailLayout/, `${name} uses the farm rail layout`)
    assert.match(src, /<FarmRail /, `${name} renders the farm list`)
    assert.match(src, /<RegionSearch</, `${name} uses the shared region search`)
    // 기상은 위쪽 '다른 지역' 줄을 없앴다(2026-10-03) — 다른 곳은 내 농장에 추가해서 본다
    if (name === 'soil') assert.match(src, /내 농장에 추가/, `${name} can add the region it is showing`)
    else assert.doesNotMatch(src, /다른 지역/, `${name} has no '다른 지역' row`)
    assert.doesNotMatch(src, /<RegionSelectShell|<AddressSelector|FarmProfileSaveBanner/, `${name} has no old region card`)
  }
  assert.match(farmRail, /fetchAddressSearch\(q, \{ leafOnly: true \}\)/, 'soil search lists only 리·리 없는 동')
})

// ③ 토양 자료가 없는 곳은 빨간 오류가 아니라 회색 '자료 없음'.
test('soil no-data is shown as an empty state, not an error', () => {
  // 오류만 ErrorState, 자료 없음은 EmptyState(회색)
  assert.match(soilPage, /result\.status === 'error' \? \(\s*<ErrorState/)
  assert.match(soilPage, /result\.status === 'empty' \? \(\s*<EmptyState className="mt-6" title="이 지역에는 토양검정 자료가 없습니다"/)
  assert.match(fertilizerFlow, /parcels\.status === 'empty' \? \(\s*<FlowWaiting>이 리에는 토양검정 자료가 없습니다/)
  assert.doesNotMatch(fertilizerFlow, /토양검정 필지를 찾지 못했습니다/)
})
