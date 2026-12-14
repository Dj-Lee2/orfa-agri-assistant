// 유기농업자재 카드 표시 포맷터 — MaterialsPage에서 분리 (P1-④ 병해충 계열 추가).

import type { MaterialKind, MaterialUsage } from '../api/dashboard/materials'

/** 자재구분 6가지(친환경농어업법 시행규칙) — 계열별 순서는 공시번호 구분 숫자 순. */
export const MATERIAL_KIND_LABELS: Record<MaterialKind, string> = {
  'soil-amend': '토양개량용',
  'crop-growth': '작물생육용',
  'soil-crop': '토양개량 및 작물생육용',
  disease: '병해관리용',
  insect: '충해관리용',
  'disease-insect': '병해충관리용',
}

export const MATERIAL_KINDS_BY_USAGE: Record<MaterialUsage, MaterialKind[]> = {
  soil: ['soil-amend', 'crop-growth', 'soil-crop'],
  pest: ['disease', 'insect', 'disease-insect'],
}

export function withCount(label: string, count?: number): string {
  return typeof count === 'number' ? `${label} (${count.toLocaleString('ko-KR')})` : label
}

export function fmtDate8(value: string): string {
  return value?.length === 8 ? `${value.slice(0, 4)}.${value.slice(4, 6)}.${value.slice(6, 8)}` : value || '-'
}

type MaterialValidityFields = {
  valid_from: string
  valid_to: string
  usage_type?: string
  data_reference_date?: string
  renewed_ahead?: boolean
}

// 유효기간 줄 문구. Grid 일간 스냅샷 전환(2026-07-23)으로 병해충 계열도 실제
// 유효기간을 보유한다. 유효기간이 아예 없는 행은 구세대(연간 CSV) pest 스냅샷
// 폴백 — "데이터 기준일 현재 유효" 표기로 대신한다.
export function materialValidityText(item: MaterialValidityFields): string {
  if (item.renewed_ahead) {
    // 원천에는 새 기간만 남는다 — 지금 기간이 이어지는 중임을 함께 적는다.
    return `갱신 · 새 기간 ${fmtDate8(item.valid_from)} ~ ${fmtDate8(item.valid_to)}`
  }
  if (item.valid_from || item.valid_to) {
    return `${fmtDate8(item.valid_from)} ~ ${fmtDate8(item.valid_to)}`
  }
  if (item.data_reference_date) {
    const ref = fmtDate8(item.data_reference_date.split('-').join(''))
    return ref === '-' ? '기준일 현재 유효' : `기준일 ${ref} 현재 유효`
  }
  return '유효기간 미기재'
}
