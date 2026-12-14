import { test } from 'vitest'
import assert from 'node:assert/strict'

import {
  calculateBlendedFertilizerPlan,
  getBlendCandidateStatus,
  rankBlendedFertilizerPlans,
  shownBlendCandidates,
  sumNutrientAmounts,
} from '../src/lib/fertilizer-blend-planning.ts'

function roundAmounts(amounts: { n: number; p: number; k: number }) {
  return {
    n: Number(amounts.n.toFixed(4)),
    p: Number(amounts.p.toFixed(4)),
    k: Number(amounts.k.toFixed(4)),
  }
}

test('calculateBlendedFertilizerPlan caps the blend at the first limiting nutrient', () => {
  const plan = calculateBlendedFertilizerPlan(
    { n: 8, p: 4, k: 4 },
    { n: 16, p: 8, k: 8 },
  )

  assert.ok(plan)
  assert.equal(plan.amountKg, 50)
  assert.equal(plan.limitingKind, 'n')
  assert.deepEqual(roundAmounts(plan.supplied), { n: 8, p: 4, k: 4 })
  assert.deepEqual(roundAmounts(plan.remaining), { n: 0, p: 0, k: 0 })
  assert.deepEqual(roundAmounts(plan.excess), { n: 0, p: 0, k: 0 })
})

test('calculateBlendedFertilizerPlan returns null when targets or content are not usable', () => {
  assert.equal(calculateBlendedFertilizerPlan({ n: null, p: 0, k: -1 }, { n: 4, p: 2, k: 1 }), null)
  assert.equal(calculateBlendedFertilizerPlan({ n: 8, p: 4, k: 4 }, { n: 0, p: 0, k: 0 }), null)
})

test('sumNutrientAmounts ignores negative residual values', () => {
  assert.equal(sumNutrientAmounts({ n: 3, p: -2, k: 1.5 }), 4.5)
})

test('getBlendCandidateStatus explains whether a candidate needs supplement or excess caution', () => {
  assert.equal(getBlendCandidateStatus(0, 0, 0), '투입 보류 후보')
  assert.equal(getBlendCandidateStatus(10, 0.05, 0.2), '초과 주의')
  assert.equal(getBlendCandidateStatus(10, 0.4, 0.05), '보완 많이 필요')
  assert.equal(getBlendCandidateStatus(10, 0.2, 0.05), '보완 필요')
  assert.equal(getBlendCandidateStatus(10, 0.05, 0.05), '균형 양호')
})

test('rankBlendedFertilizerPlans excludes custom by default and ranks an exact custom blend first when requested', () => {
  const withoutCustom = rankBlendedFertilizerPlans(
    { n: 10, p: 10, k: 10 },
    { n: 5, p: 5, k: 5 },
  )

  assert.ok(withoutCustom.length > 0)
  assert.equal(withoutCustom.some((candidate) => candidate.code === 'custom'), false)

  const withCustom = rankBlendedFertilizerPlans(
    { n: 10, p: 10, k: 10 },
    { n: 5, p: 5, k: 5 },
    true,
  )

  assert.equal(withCustom[0].code, 'custom')
  assert.equal(withCustom[0].statusLabel, '균형 양호')
  assert.equal(withCustom[0].fitScore, 100)
  assert.deepEqual(roundAmounts(withCustom[0].remaining), { n: 0, p: 0, k: 0 })
  assert.deepEqual(roundAmounts(withCustom[0].excess), { n: 0, p: 0, k: 0 })
})

test('shownBlendCandidates: 화학비료는 먼저 권하지 않고, 직접 고른 경우에만 한 줄로 붙는다', () => {
  // 가평 노지 고추 실측에 가까운 남은 필요량 — 전체 순위 1·2위는 화학비료(21-17-17·16-8-8)
  const candidates = rankBlendedFertilizerPlans({ n: 19.9, p: 23.3, k: 26.1 }, { n: 4, p: 2, k: 1 })
  assert.deepEqual(candidates.slice(0, 2).map((c) => c.code), ['compound-211717', 'custom-blend-1688'])
  assert.deepEqual(candidates.map((c) => c.chemical), [true, true, false, false])

  const organicDefault = shownBlendCandidates(candidates, 'organic-balanced-421')
  assert.deepEqual(organicDefault.map((c) => [c.code, c.rank]), [['low-phosphorus-614', 1], ['organic-balanced-421', 2]])
  assert.equal(organicDefault.some((c) => c.chemical), false)

  const choseChemical = shownBlendCandidates(candidates, 'compound-211717')
  assert.deepEqual(choseChemical.map((c) => [c.code, c.rank, c.chemical]), [['low-phosphorus-614', 1, false], ['organic-balanced-421', 2, false], ['compound-211717', 0, true]])

  // 쓰지 않음·모르는 코드·빈 값이면 화학비료가 아닌 후보만
  for (const current of ['none', 'nope', '']) assert.deepEqual(shownBlendCandidates(candidates, current).map((c) => c.code), ['low-phosphorus-614', 'organic-balanced-421'])
  // 후보가 없으면 빈 목록, 입력 배열은 바꾸지 않는다
  assert.deepEqual(shownBlendCandidates([], 'organic-balanced-421'), [])
  assert.equal('rank' in candidates[0], false)
  // 직접 입력(custom)은 화학비료가 아니라 순위 안에 든다
  const withCustom = rankBlendedFertilizerPlans({ n: 19.9, p: 23.3, k: 26.1 }, { n: 4, p: 2, k: 1 }, true)
  assert.equal(shownBlendCandidates(withCustom, 'custom').some((c) => c.code === 'custom' && c.rank > 0 && !c.chemical), true)
  // 후보가 많아 limit 밖으로 밀린 유기질 제품은 순위를 붙여 한 줄 더
  assert.deepEqual(shownBlendCandidates(candidates, 'organic-balanced-421', 1).map((c) => [c.code, c.rank]), [['low-phosphorus-614', 1], ['organic-balanced-421', 2]])
})

test('화학비료 표시는 ⑤·⑥ 고르기 목록과 계산 근거 후보 비교가 함께 쓴다', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')
  const flow = read('components/dashboard/fertilizer/FertilizerFlow.tsx')
  assert.equal((flow.match(/<optgroup label=\{CHEMICAL_GROUP_LABEL\}>/g) ?? []).length, 2)
  assert.match(flow, /shownBlendCandidates\(flow\.blend\.candidates, s\.blendCode\)/)
  const detail = read('components/dashboard/fertilizer/PrescriptionResultSection.tsx')
  assert.match(detail, /candidate\.chemical \? '화학비료\(일반 재배용\)' : `추천 후보 \$\{index \+ 1\}`/)
  const { PRODUCT_FERTILIZER_PRESETS } = await import('../src/lib/fertilizer-calculations.ts')
  assert.deepEqual(
    Object.fromEntries(Object.entries(PRODUCT_FERTILIZER_PRESETS).map(([kind, presets]) => [kind, presets.filter((p) => p.chemical).map((p) => p.code)])),
    { n: ['urea', 'ammonium-sulfate'], p: ['fused-phosphate', 'superphosphate'], k: ['potassium-sulfate', 'potassium-chloride'] },
  )
})
