import { describe, expect, test } from 'vitest'

import {
  BLEND_NONE,
  DEFAULT_FLOW_SETTINGS,
  EMPTY_FLOW_STATE,
  cleanFlowState,
  computeFertilizerFlow,
  coverage,
  prepItems,
  prescribedCompostKg,
  type FertilizerFlowSettings,
} from '../src/lib/fertilizer-flow.ts'
import {
  calculateNutrientTotal,
  calculateOrganicNutrientCredit,
  calculateProductAmountFromNutrient,
  calculateRemainingNutrient,
  convertAreaToTenAre,
} from '../src/lib/fertilizer-calculations.ts'
import { calculateBlendedFertilizerPlan } from '../src/lib/fertilizer-blend-planning.ts'
import type { FertilizerPrescriptionItem } from '../src/types/dashboard.ts'

// 흙토람 실제 응답(경기 가평 설악면 회곡리 576, 고추(노지), 2026-10-03 조회) — 비식별 처방값만
const DATA: FertilizerPrescriptionItem = {
  pnu_code: '0000000000000000000',
  address: '시험 필지',
  crop_code: '00019',
  crop_name: '고추(노지)',
  pre_n: '12.5', pre_p: '25.7', pre_k: '17.3',
  post_n: '10.3', post_p: '0.0', post_k: '11.5',
  compost_cattl: '2500', compost_pig: '550', compost_chick: '425', compost_mix: '813',
}

const manual: FertilizerFlowSettings = { ...DEFAULT_FLOW_SETTINGS, organicFollow: false }

describe('노드 흐름 계산 = 예전 화면 계산', () => {
  test('필요량·유기자재·부족분·복합비료·단일 비료가 같은 함수 결과와 같다', () => {
    const flow = computeFertilizerFlow(DATA, manual)
    const factor = convertAreaToTenAre('10', 'are')
    expect(factor).toBe(1)
    const required = { n: calculateNutrientTotal('12.5', '10.3', factor), p: calculateNutrientTotal('25.7', '0.0', factor), k: calculateNutrientTotal('17.3', '11.5', factor) }
    expect(flow.required).toEqual(required)
    const credit = { n: calculateOrganicNutrientCredit('1000', 1.2, 30), p: calculateOrganicNutrientCredit('1000', 1.0, 30), k: calculateOrganicNutrientCredit('1000', 1.1, 30) }
    expect(flow.organic.credit).toEqual(credit)
    const remaining = { n: calculateRemainingNutrient(required.n, credit.n), p: calculateRemainingNutrient(required.p, credit.p), k: calculateRemainingNutrient(required.k, credit.k) }
    expect(flow.remaining).toEqual(remaining)
    const plan = calculateBlendedFertilizerPlan(remaining, { n: 4, p: 2, k: 1 })
    expect(flow.blend.plan).toEqual(plan)
    expect(flow.products.rows.map((r) => r.value)).toEqual([
      calculateProductAmountFromNutrient(plan!.remaining.n, 46),
      calculateProductAmountFromNutrient(plan!.remaining.p, 20),
      calculateProductAmountFromNutrient(plan!.remaining.k, 50),
    ])
  })

  test('실제 숫자: 고추(노지) 10a — 필요 N 22.8 · P 25.7 · K 28.8, 혼합퇴비 1톤 뒤 N 19.2 · P 22.7 · K 25.5', () => {
    const flow = computeFertilizerFlow(DATA, manual)
    expect(flow.required.n).toBeCloseTo(22.8, 6)
    expect(flow.required.p).toBeCloseTo(25.7, 6)
    expect(flow.required.k).toBeCloseTo(28.8, 6)
    expect(flow.remaining.n).toBeCloseTo(19.2, 6)
    expect(flow.remaining.p).toBeCloseTo(22.7, 6)
    expect(flow.remaining.k).toBeCloseTo(25.5, 6)
    // 4-2-1 복합비료는 질소에 맞춰 480kg, 인산·칼리는 단일 비료로
    expect(flow.blend.plan?.amountKg).toBeCloseTo(480, 6)
    expect(flow.blend.plan?.limitingKind).toBe('n')
  })

  test('면적을 바꾸면 필요량이 비례한다(300평 = 10a의 0.99배)', () => {
    const flow = computeFertilizerFlow(DATA, { ...manual, areaValue: '300', areaUnit: 'pyeong' })
    expect(flow.areaFactor).toBeCloseTo(0.9917355, 6)
    expect(flow.required.n).toBeCloseTo(22.8 * 0.9917355, 5)
    expect(flow.areaLabel).toBe('300 평')
  })

  test('복합비료를 쓰지 않으면 부족분 전체를 단일 비료로', () => {
    const flow = computeFertilizerFlow(DATA, { ...manual, blendCode: BLEND_NONE })
    expect(flow.blend.used).toBe(false)
    expect(flow.blend.plan).toBeNull()
    expect(flow.products.targets).toEqual(flow.remaining)
    expect(flow.products.rows[0].value).toBe(calculateProductAmountFromNutrient(flow.remaining.n, 46))
  })

  test('처방 전(자료 없음)에는 필요량이 비어 있고 준비물은 유기자재만', () => {
    const flow = computeFertilizerFlow(null, manual)
    expect(flow.required).toEqual({ n: null, p: null, k: null })
    expect(flow.blend.plan).toBeNull()
    expect(prepItems(flow, manual).map((i) => i.kind)).toEqual(['유기자재'])
  })
})

describe('처방 퇴비량 따르기', () => {
  test('같은 종류 퇴비가 처방에 있으면 투입량 = 처방량 × 면적', () => {
    expect(prescribedCompostKg(DATA, 'mixed-compost', 1)).toBe('813')
    expect(prescribedCompostKg(DATA, 'cattle-compost', 0.5)).toBe('1250')
    expect(prescribedCompostKg(DATA, 'oil-cake', 1)).toBeNull()
    const flow = computeFertilizerFlow(DATA, DEFAULT_FLOW_SETTINGS)
    expect(flow.organic.fromPrescription).toBe(true)
    expect(flow.organic.amountKg).toBe('813')
    expect(flow.organic.credit.n).toBeCloseTo(813 * 0.012 * 0.3, 6)
  })

  test('사용자가 투입량을 고치면(따르기 끔) 그 값을 쓴다', () => {
    const flow = computeFertilizerFlow(DATA, { ...DEFAULT_FLOW_SETTINGS, organicFollow: false, organicAmountKg: '500' })
    expect(flow.organic.fromPrescription).toBe(false)
    expect(flow.organic.amountKg).toBe('500')
  })
})

describe('성분별 채움 막대·준비물', () => {
  test('유기자재 + 복합비료 + 단일 비료 = 필요량(넘침 없음)', () => {
    const flow = computeFertilizerFlow(DATA, manual)
    for (const row of coverage(flow)) {
      expect(row.organic + row.blend + row.single).toBeCloseTo(row.required, 6)
      expect(row.over).toBeCloseTo(0, 6)
    }
  })

  test('유기자재가 필요량보다 많이 내면 넘친 양을 센다', () => {
    // 혼합퇴비 10톤 × N 1.2% × 30% = 질소 36kg > 필요 22.8kg → 13.2kg 넘침, 복합비료·단일 비료 0
    const flow = computeFertilizerFlow(DATA, { ...manual, organicAmountKg: '10000' })
    const n = coverage(flow).find((r) => r.kind === 'n')!
    expect(n.organic).toBeCloseTo(22.8, 6)
    expect(n.over).toBeCloseTo(13.2, 6)
    expect(n.blend + n.single).toBeCloseTo(0, 6)
  })

  test('준비물: 유기자재 → 복합비료 → 0보다 큰 단일 비료', () => {
    const flow = computeFertilizerFlow(DATA, manual)
    const items = prepItems(flow, manual)
    expect(items[0]).toMatchObject({ kind: '유기자재', amountKg: 1000 })
    expect(items[1]).toMatchObject({ kind: '복합비료' })
    expect(items[1].amountKg).toBeCloseTo(480, 6)
    expect(items.slice(2).every((i) => i.kind === '단일 비료' && i.amountKg > 0)).toBe(true)
  })
})

describe('저장값 정리', () => {
  test('깨진 값·모르는 코드는 기본값으로', () => {
    expect(cleanFlowState(null)).toEqual(EMPTY_FLOW_STATE)
    const cleaned = cleanFlowState({
      region: { code: '12345', label: 'x' },
      crop: { code: '00019', name: '고추(노지)' },
      riceQuality: '9',
      startDate: '2026-13',
      settings: { areaUnit: 'acre', organicCode: 'nope', blendCode: 'nope', productCodes: { n: 'nope', p: 'superphosphate' }, animix: { cattl: 500 }, organicAmountKg: '1e9' },
    })
    expect(cleaned.region).toBeNull()
    expect(cleaned.crop).toEqual({ code: '00019', name: '고추(노지)' })
    expect(cleaned.riceQuality).toBe('1')
    expect(cleaned.startDate).toBe('')
    expect(cleaned.settings.areaUnit).toBe('are')
    expect(cleaned.settings.organicCode).toBe('mixed-compost')
    expect(cleaned.settings.blendCode).toBe(DEFAULT_FLOW_SETTINGS.blendCode)
    expect(cleaned.settings.productCodes).toEqual({ n: 'urea', p: 'superphosphate', k: 'potassium-sulfate' })
    expect(cleaned.settings.animix.cattl).toBe(25)
    expect(cleaned.settings.organicAmountKg).toBe('1000')
  })

  test('복합비료 쓰지 않음·정상 리 코드는 그대로', () => {
    const cleaned = cleanFlowState({ region: { code: '4182031023', label: '경기도 가평군 설악면 회곡리' }, parcel: '576|밭', settings: { blendCode: BLEND_NONE, organicFollow: false } })
    expect(cleaned.region?.code).toBe('4182031023')
    expect(cleaned.parcel).toBe('576|밭')
    expect(cleaned.settings.blendCode).toBe(BLEND_NONE)
    expect(cleaned.settings.organicFollow).toBe(false)
  })
})
