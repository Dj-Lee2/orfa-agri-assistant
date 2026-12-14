import { describe, expect, test } from 'vitest'

import {
  addDaysToDate,
  amountText,
  calculateNutrientTotal,
  calculateOrganicNutrientCredit,
  calculateProductAmount,
  calculateProductAmountFromNutrient,
  calculateRemainingNutrient,
  convertAreaToTenAre,
  formatFertilizerAmount,
  formatRemainingAmount,
  getOrganicMaterialContent,
  getOrganicMaterialPreset,
  getProductContentPercent,
  parseFertilizerAmount,
  scalePrescriptionRows,
} from '../src/lib/fertilizer-calculations.ts'

describe('면적 환산 (10a 기준)', () => {
  test('단위별 환산 계수', () => {
    expect(convertAreaToTenAre('10', 'are')).toBeCloseTo(1)
    expect(convertAreaToTenAre('1000', 'm2')).toBeCloseTo(1)
    expect(convertAreaToTenAre('302.5', 'pyeong')).toBeCloseTo(1, 2)
    expect(convertAreaToTenAre('1', 'ha')).toBeCloseTo(10)
  })

  test('0 이하·비수치 입력은 null', () => {
    expect(convertAreaToTenAre('0', 'are')).toBeNull()
    expect(convertAreaToTenAre('-3', 'm2')).toBeNull()
    expect(convertAreaToTenAre('abc', 'ha')).toBeNull()
  })
})

describe('처방량 파싱·포맷', () => {
  test('콤마 포함 수치 파싱, 실패 시 null', () => {
    expect(parseFertilizerAmount('1,234.5')).toBe(1234.5)
    expect(parseFertilizerAmount(' 12 ')).toBe(12)
    expect(parseFertilizerAmount('자료없음')).toBeNull()
    expect(parseFertilizerAmount(undefined)).toBeNull()
  })

  test('100 이상은 소수 1자리, 미만은 2자리까지', () => {
    expect(formatFertilizerAmount(123.456)).toBe('123.5')
    expect(formatFertilizerAmount(21.739)).toBe('21.7')
    expect(formatFertilizerAmount(6.739)).toBe('6.74')
    expect(formatFertilizerAmount(1234.56)).toBe('1,234.6')
  })

  test('amountText는 null/undefined를 대시로', () => {
    expect(amountText(null)).toBe('-')
    expect(amountText(3.2)).toBe('3.2 kg')
  })
})

describe('제품 준비량 계산', () => {
  test('요소(N 46%)로 질소 10kg 필요 시 21.7kg(10kg 이상은 소수 첫째 자리)', () => {
    expect(calculateProductAmount('10', 46)).toBe('21.7')
    expect(calculateProductAmount('2', 46)).toBe('4.35')
  })

  test('면적 계수 반영·불능 입력은 undefined', () => {
    expect(calculateProductAmount('10', 46, 2)).toBe('43.5')
    expect(calculateProductAmount('10', 0)).toBeUndefined()
    expect(calculateProductAmount(undefined, 46)).toBeUndefined()
    expect(calculateProductAmount('10', 46, null)).toBeUndefined()
  })

  test('성분량 기반 직접 계산', () => {
    expect(calculateProductAmountFromNutrient(5, 50)).toBe('10')
    expect(calculateProductAmountFromNutrient(null, 50)).toBeUndefined()
  })

  test('custom 코드는 사용자 함량 사용', () => {
    expect(getProductContentPercent('n', 'custom', 12)).toBe(12)
    expect(getProductContentPercent('n', 'urea', 99)).toBe(46)
  })
})

describe('유기자원 공급량(크레딧)', () => {
  test('1,000kg × N 1.2% × 이용률 30% = 3.6kg', () => {
    expect(calculateOrganicNutrientCredit('1000', 1.2, 30)).toBeCloseTo(3.6)
  })

  test('0 이하·비수치 입력은 null', () => {
    expect(calculateOrganicNutrientCredit('0', 1.2, 30)).toBeNull()
    expect(calculateOrganicNutrientCredit('abc', 1.2, 30)).toBeNull()
  })

  test('프리셋 조회와 custom 성분 대체', () => {
    const preset = getOrganicMaterialPreset('chicken-compost')
    expect(preset.name).toBe('계분퇴비')
    expect(getOrganicMaterialContent(preset, 'chicken-compost', 9, 9, 9)).toEqual({ n: 2.5, p: 2.5, k: 1.8 })
    expect(getOrganicMaterialContent(preset, 'custom', 9, 8, 7)).toEqual({ n: 9, p: 8, k: 7 })
    expect(getOrganicMaterialPreset('없는코드').code).toBe('mixed-compost')
  })
})

describe('필요량-공급량 결산', () => {
  test('밑거름+웃거름 합산과 면적 계수', () => {
    expect(calculateNutrientTotal('5', '3', 1)).toBe(8)
    expect(calculateNutrientTotal('5', undefined, 2)).toBe(10)
    expect(calculateNutrientTotal(undefined, undefined, 1)).toBeNull()
    expect(calculateNutrientTotal('5', '3', null)).toBeNull()
  })

  test('잔여 필요량은 음수로 내려가지 않음', () => {
    expect(calculateRemainingNutrient(10, 3)).toBe(7)
    expect(calculateRemainingNutrient(3, 10)).toBe(0)
    expect(calculateRemainingNutrient(null, 3)).toBeNull()
  })

  test('초과 공급은 라벨로 표시', () => {
    expect(formatRemainingAmount(10, 3)).toBe('7')
    expect(formatRemainingAmount(3, 10)).toBe('0 (초과 7)')
    expect(formatRemainingAmount(null, 3)).toBeUndefined()
  })
})

describe('처방표 스케일링·일정', () => {
  test('scalePrescriptionRows는 면적 계수를 적용하고 불능 값은 비움', () => {
    const rows = scalePrescriptionRows(
      [
        { label: 'N', value: '10' },
        { label: 'P', value: '자료없음' },
      ],
      2,
    )
    expect(rows[0]).toEqual({ label: 'N', value: '20' })
    expect(rows[1].value).toBeUndefined()
  })

  test('addDaysToDate는 월 경계를 넘겨도 안전', () => {
    expect(addDaysToDate('2026-07-30', 5)).toBe('2026-08-04')
    expect(addDaysToDate('2026-12-31', 1)).toBe('2027-01-01')
    expect(addDaysToDate('', 3)).toBeNull()
    expect(addDaysToDate('not-a-date', 3)).toBeNull()
  })
})
