import { describe, expect, test } from 'vitest'

import { fmtDate8, MATERIAL_KIND_LABELS, MATERIAL_KINDS_BY_USAGE, materialValidityText, withCount } from '../src/lib/materials-display.ts'

describe('자재 카드 날짜 포맷터', () => {
  test('8자리 날짜 → 점 구분, 그 외는 원문 또는 대시', () => {
    expect(fmtDate8('20261019')).toBe('2026.10.19')
    expect(fmtDate8('2026')).toBe('2026')
    expect(fmtDate8('')).toBe('-')
  })
})

describe('유효기간 줄 문구', () => {
  test('토양개량·작물생육 계열은 유효기간 범위 표기', () => {
    expect(materialValidityText({ valid_from: '20251019', valid_to: '20281018', usage_type: 'soil' }))
      .toBe('2025.10.19 ~ 2028.10.18')
  })

  test('usage_type 없는 과거 행도 범위 표기 유지', () => {
    expect(materialValidityText({ valid_from: '20100101', valid_to: '20110101' }))
      .toBe('2010.01.01 ~ 2011.01.01')
  })

  test('병해충 계열도 유효기간이 있으면 범위 표기 (Grid 일간 스냅샷)', () => {
    expect(materialValidityText({
      valid_from: '20260319', valid_to: '20290318', usage_type: 'pest',
    })).toBe('2026.03.19 ~ 2029.03.18')
  })

  test('구세대 pest 행(유효기간 없음)은 데이터 기준일 현재 유효 표기', () => {
    expect(materialValidityText({
      valid_from: '', valid_to: '', usage_type: 'pest', data_reference_date: '2026-06-16',
    })).toBe('기준일 2026.06.16 현재 유효')
  })

  test('유효기간·기준일 모두 없는 행 방어', () => {
    expect(materialValidityText({ valid_from: '', valid_to: '', usage_type: 'pest' }))
      .toBe('유효기간 미기재')
  })

  test('종료일만 있는 행은 대시로 시작하는 범위 표기', () => {
    expect(materialValidityText({ valid_from: '', valid_to: '20290318', usage_type: 'pest' }))
      .toBe('- ~ 2029.03.18')
  })
})

describe('자재구분 6가지', () => {
  test('계열마다 공시번호 구분 숫자 순서로 3개씩', () => {
    expect(MATERIAL_KINDS_BY_USAGE.soil.map((k) => MATERIAL_KIND_LABELS[k])).toEqual(['토양개량용', '작물생육용', '토양개량 및 작물생육용'])
    expect(MATERIAL_KINDS_BY_USAGE.pest.map((k) => MATERIAL_KIND_LABELS[k])).toEqual(['병해관리용', '충해관리용', '병해충관리용'])
  })

  test('건수 붙이기 — 건수 없으면 이름만', () => {
    expect(withCount('충해관리용', 1320)).toBe('충해관리용 (1,320)')
    expect(withCount('충해관리용')).toBe('충해관리용')
  })

  test('미리 갱신된 공시는 지금 유효 + 새 기간 표기', () => {
    expect(materialValidityText({ valid_from: '20261125', valid_to: '20291124', usage_type: 'soil', renewed_ahead: true }))
      .toBe('갱신 · 새 기간 2026.11.25 ~ 2029.11.24')
  })
})
