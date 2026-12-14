import type { FertilizerPrescriptionItem, SoilItem } from '../types/dashboard'
import type { BlendedFertilizerPlan, NutrientKind } from './fertilizer-blend-planning'
import {
  API_SOURCE,
  NUTRIENT_LABELS,
  amountText,
  formatBlendAmount,
  valueWithKgOrDash,
} from './fertilizer-calculations'

const FERTILIZER_SHARE_HISTORY_KEY = 'orfa:fertilizer-share-history'
export const MAX_FERTILIZER_SHARE_HISTORY = 5

export type FertilizerShareRecord = {
  id: string
  title: string
  cropName: string
  address: string
  areaLabel: string
  savedAt: string
  summary: string
}

export type FertilizerShareContext = {
  data: FertilizerPrescriptionItem
  soil: SoilItem | null
  soilAddress: string
  areaLabel: string
  areaMultiplierLabel: string
  organicMaterialName: string
  organicAmountKg: string
  organicAvailability: number
  required: Record<NutrientKind, number | null>
  organicCredit: Record<NutrientKind, number | null>
  remaining: Record<NutrientKind, number | null>
  productLabels: Record<NutrientKind, string>
  productAmounts: Record<NutrientKind, string | undefined>
  blendedName: string
  blendedPlan: BlendedFertilizerPlan | null
}

export function buildFertilizerShareText(context: FertilizerShareContext) {
  const address = context.data.address || context.soil?.address || context.soilAddress || '주소 미입력'
  const blendedSummary = context.blendedPlan
    ? `${context.blendedName} ${formatBlendAmount(context.blendedPlan.amountKg)} · 기준 ${NUTRIENT_LABELS[context.blendedPlan.limitingKind]} · 남은 부족분 N ${amountText(context.blendedPlan.remaining.n)}, P₂O₅ ${amountText(context.blendedPlan.remaining.p)}, K₂O ${amountText(context.blendedPlan.remaining.k)}`
    : '복합비료 계산 불가'

  return [
    'ORFA 비료 처방 공유 요약',
    `작성: ${new Date().toLocaleString('ko-KR')}`,
    '',
    `[필지·작물]`,
    `- 작물: ${context.data.crop_name}`,
    `- 주소: ${address}`,
    `- 면적: ${context.areaLabel} · 10a 기준 ${context.areaMultiplierLabel}`,
    `- 출처: ${API_SOURCE}`,
    '',
    `[처방 필요량 · 입력 면적 기준]`,
    `- 질소(N): ${amountText(context.required.n)}`,
    `- 인산(P₂O₅): ${amountText(context.required.p)}`,
    `- 칼리(K₂O): ${amountText(context.required.k)}`,
    '',
    `[유기자재 크레딧]`,
    `- 자재: ${context.organicMaterialName} ${Number(context.organicAmountKg || 0).toLocaleString('ko-KR')} kg · 당년 이용률 ${context.organicAvailability}%`,
    `- 공급 가능량: N ${amountText(context.organicCredit.n)}, P₂O₅ ${amountText(context.organicCredit.p)}, K₂O ${amountText(context.organicCredit.k)}`,
    `- 차감 후 부족분: N ${amountText(context.remaining.n)}, P₂O₅ ${amountText(context.remaining.p)}, K₂O ${amountText(context.remaining.k)}`,
    '',
    `[제품 준비량]`,
    `- ${context.productLabels.n}: ${valueWithKgOrDash(context.productAmounts.n)}`,
    `- ${context.productLabels.p}: ${valueWithKgOrDash(context.productAmounts.p)}`,
    `- ${context.productLabels.k}: ${valueWithKgOrDash(context.productAmounts.k)}`,
    '',
    `[복합비료 계획]`,
    `- ${blendedSummary}`,
    '',
    `주의: 이 요약은 국립농업과학원 기준 처방과 입력값을 바탕으로 한 보조 계산입니다. 실제 투입 전 제품 성분표, 유기농 허용자재 여부, 작물 생육단계, 토양수분·EC, 지역 지도기관 권고를 최종 확인하십시오.`,
  ].join('\n')
}

export function readFertilizerShareRecords(): FertilizerShareRecord[] {
  if (typeof window === 'undefined') return []
  try {
    const parsed = JSON.parse(window.localStorage.getItem(FERTILIZER_SHARE_HISTORY_KEY) || '[]')
    return Array.isArray(parsed) ? parsed.slice(0, MAX_FERTILIZER_SHARE_HISTORY) : []
  } catch {
    return []
  }
}

export function saveFertilizerShareRecord(record: FertilizerShareRecord) {
  const existing = readFertilizerShareRecords().filter((item) => item.id !== record.id)
  const next = [record, ...existing].slice(0, MAX_FERTILIZER_SHARE_HISTORY)
  window.localStorage.setItem(FERTILIZER_SHARE_HISTORY_KEY, JSON.stringify(next))
  return next
}

export function removeFertilizerShareRecord(recordId: string) {
  const next = readFertilizerShareRecords().filter((item) => item.id !== recordId)
  if (next.length > 0) {
    window.localStorage.setItem(FERTILIZER_SHARE_HISTORY_KEY, JSON.stringify(next))
  } else {
    window.localStorage.removeItem(FERTILIZER_SHARE_HISTORY_KEY)
  }
  return next
}

export function makeFertilizerShareRecordId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `fertilizer-share-${crypto.randomUUID()}`
  }
  return `fertilizer-share-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
}

