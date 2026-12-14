import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'vitest'

// 비료 처방 화면(노드 흐름)은 계산을 직접 하지 않는다 — 계산은 lib, 자료 받기는 훅, 화면은 그리기만.
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')
const page = read('../src/components/dashboard/FertilizerPage.tsx')
const flowView = read('../src/components/dashboard/fertilizer/FertilizerFlow.tsx')
const flowLib = read('../src/lib/fertilizer-flow.ts')
const hooks = read('../src/components/dashboard/fertilizer/use-fertilizer-flow.ts')
const helpers = read('../src/lib/fertilizer-calculations.ts')
const share = read('../src/lib/fertilizer-share.ts')

test('fertilizer calculation, share, and fetch helpers live outside the page component', () => {
  assert.match(helpers, /export function calculateProductAmount/)
  assert.match(helpers, /export function calculateOrganicNutrientCredit/)
  assert.match(helpers, /export function schedulePeriod/)
  assert.match(helpers, /export const PRODUCT_FERTILIZER_PRESETS/)
  assert.match(share, /export function buildFertilizerShareText/)
  assert.match(share, /export function readFertilizerShareRecords/)
  // 흐름 계산은 예전 화면과 같은 함수를 부른다
  assert.match(flowLib, /export function computeFertilizerFlow/)
  for (const fn of ['calculateNutrientTotal', 'calculateOrganicNutrientCredit', 'calculateRemainingNutrient', 'calculateBlendedFertilizerPlan', 'rankBlendedFertilizerPlans', 'calculateProductAmountFromNutrient']) {
    assert.match(flowLib, new RegExp(`${fn}\\(`), `flow uses ${fn}`)
  }
  assert.match(hooks, /fetchFertilizerPrescription\(params\)/)
  assert.match(page, /<FertilizerFlow \/>/)
  // 화면 파일에는 계산식·요청을 직접 두지 않는다
  assert.doesNotMatch(flowView, /fetchFertilizerPrescription\(|fetchSoilScore\(|fetchCropList\(/)
  assert.doesNotMatch(flowView, /\* 100\) \/|\/ 100\) \*/)
  assert.doesNotMatch(flowView, /^function calculate/m)
  assert.ok(!existsSync(new URL('../src/components/dashboard/FertilizerPanel.tsx', import.meta.url)), 'old wizard panel removed')
})

test('fertilizer page is one node flow: 필지 → 작물·면적 → 처방 성분량 → 퇴비·유기자재 → 복합비료 → 단일 비료 → 준비할 것', () => {
  const steps = [...flowView.matchAll(/step=\{(\d)\}\s+title="([^"]+)"/g)].map((m) => `${m[1]} ${m[2]}`)
  assert.deepEqual(steps, ['1 필지', '2 작물·면적', '3 처방 성분량', '4 퇴비·유기자재', '5 복합비료', '6 단일 비료', '7 준비할 것'])
  // 조회 단추 없이 바로 계산 — 처방은 필지·작물이 정해지면 훅이 받는다
  assert.doesNotMatch(flowView, /비료 처방 계산하기|처방 조회/)
  assert.match(flowView, /usePrescription\(params\)/)
  // 노드 사이 선, 계산 근거는 접기, 인쇄용 1장 처방서는 그대로
  assert.match(flowView, /<FlowEdges containerRef=\{canvasRef\}/)
  assert.match(flowView, /<Disclosure summary="계산 근거 자세히 보기"/)
  assert.match(flowView, /<FertilizerPrintSheet/)
  // 휴대폰: 결과가 나오면 ④~⑥ 설정은 접고(바꾸기), 맨 위에 준비물 한 줄 + ⑦로 내려가기
  assert.equal((flowView.match(/foldOnMobile\n\s+step=\{[456]\}/g) || []).length, 3)
  assert.match(flowView, /<MobileResultJump /)
  // 고른 값은 이 기기에 기억
  assert.match(flowLib, /FLOW_STORAGE_KEY = 'orfa\.fertilizer\.flow'/)
})
