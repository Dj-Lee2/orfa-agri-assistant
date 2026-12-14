import type { NutrientAmounts, NutrientKind } from './fertilizer-blend-planning'
import type { FertilizerPrescriptionItem } from '../types/dashboard'

export type AreaUnit = 'are' | 'm2' | 'pyeong' | 'ha'
export type ProductPreset = { code: string; name: string; contentPercent: number; contentLabel: string; chemical?: boolean }
export type OrganicMaterialPreset = {
  code: string
  name: string
  nPercent: number
  pPercent: number
  kPercent: number
  availabilityPercent: number
  defaultAmountKg: number
  note: string
}
export type FertilizerResponse = {
  status?: 'ok' | 'unsupported' | 'error'
  message?: string
  item?: FertilizerPrescriptionItem | null
  source?: string
  unit?: string
}

export const API_SOURCE = '국립농업과학원 기준 비료사용처방'
export const AREA_UNITS: { code: AreaUnit; label: string; help: string }[] = [
  { code: 'are', label: 'a', help: '10a = 1,000㎡' },
  { code: 'm2', label: '㎡', help: '1,000㎡ = 10a' },
  { code: 'pyeong', label: '평', help: '약 302.5평 = 10a' },
  { code: 'ha', label: 'ha', help: '1ha = 10,000㎡' },
]
export const AREA_UNIT_LABELS: Record<AreaUnit, string> = {
  are: 'a',
  m2: '㎡',
  pyeong: '평',
  ha: 'ha',
}

export const NUTRIENT_LABELS: Record<NutrientKind, string> = {
  n: '질소 (N)',
  p: '인산 (P₂O₅)',
  k: '칼리 (K₂O)',
}
export const PRODUCT_FERTILIZER_PRESETS: Record<NutrientKind, ProductPreset[]> = {
  // chemical = 화학비료 — ⑥ 고르기 목록에서 '화학비료(일반 재배용)' 묶음으로 따로 보인다
  n: [
    { code: 'urea', name: '요소', contentPercent: 46, contentLabel: 'N 46%', chemical: true },
    { code: 'ammonium-sulfate', name: '유안', contentPercent: 21, contentLabel: 'N 21%', chemical: true },
    { code: 'organic-n', name: '유기질비료 예시', contentPercent: 4, contentLabel: 'N 4%' },
    { code: 'custom', name: '사용자 성분함량', contentPercent: 0, contentLabel: '직접 입력' },
  ],
  p: [
    { code: 'fused-phosphate', name: '용성인비', contentPercent: 20, contentLabel: 'P₂O₅ 20%', chemical: true },
    { code: 'superphosphate', name: '과인산석회', contentPercent: 17, contentLabel: 'P₂O₅ 17%', chemical: true },
    { code: 'organic-p', name: '유기질비료 예시', contentPercent: 2, contentLabel: 'P₂O₅ 2%' },
    { code: 'custom', name: '사용자 성분함량', contentPercent: 0, contentLabel: '직접 입력' },
  ],
  k: [
    { code: 'potassium-sulfate', name: '황산가리', contentPercent: 50, contentLabel: 'K₂O 50%', chemical: true },
    { code: 'potassium-chloride', name: '염화가리', contentPercent: 60, contentLabel: 'K₂O 60%', chemical: true },
    { code: 'organic-k', name: '유기질비료 예시', contentPercent: 1, contentLabel: 'K₂O 1%' },
    { code: 'custom', name: '사용자 성분함량', contentPercent: 0, contentLabel: '직접 입력' },
  ],
}
export const ORGANIC_MATERIAL_PRESETS: OrganicMaterialPreset[] = [
  { code: 'mixed-compost', name: '혼합퇴비', nPercent: 1.2, pPercent: 1.0, kPercent: 1.1, availabilityPercent: 30, defaultAmountKg: 1000, note: '혼합퇴비 예시값' },
  { code: 'cattle-compost', name: '우분퇴비', nPercent: 1.0, pPercent: 0.7, kPercent: 1.0, availabilityPercent: 25, defaultAmountKg: 1000, note: '완숙 우분퇴비 예시값' },
  { code: 'pig-compost', name: '돈분퇴비', nPercent: 1.7, pPercent: 2.2, kPercent: 1.4, availabilityPercent: 35, defaultAmountKg: 800, note: '돈분퇴비 예시값' },
  { code: 'chicken-compost', name: '계분퇴비', nPercent: 2.5, pPercent: 2.5, kPercent: 1.8, availabilityPercent: 40, defaultAmountKg: 600, note: '계분퇴비 예시값' },
  { code: 'oil-cake', name: '유박·유기질비료', nPercent: 4.0, pPercent: 2.0, kPercent: 1.0, availabilityPercent: 50, defaultAmountKg: 200, note: '유기질비료 예시값' },
  { code: 'custom', name: '사용자 성분함량', nPercent: 1.2, pPercent: 1.0, kPercent: 1.0, availabilityPercent: 30, defaultAmountKg: 1000, note: '제품 성분표 기준 직접 입력' },
]
export type SoilInterpretationKey = 'acid' | 'om' | 'vldpha' | 'k' | 'elcd'
export type SoilInterpretationField = {
  key: SoilInterpretationKey
  label: string
  unit: string
}
export const SOIL_INTERPRETATION_FIELDS: SoilInterpretationField[] = [
  { key: 'acid', label: 'pH', unit: '' },
  { key: 'om', label: '유기물', unit: 'g/kg' },
  { key: 'vldpha', label: '유효인산', unit: 'mg/kg' },
  { key: 'k', label: '치환성 칼륨', unit: 'cmol+/kg' },
  { key: 'elcd', label: 'EC', unit: 'dS/m' },
]
export const RICE_QUALITY = [
  { code: '1', name: '고품질쌀(9kg)' },
  { code: '2', name: '최고쌀(7kg)' },
  { code: '3', name: '보통쌀(11kg)' },
]

export function formatExamDate(value?: string) {
  if (!value || value.length < 8) return '-'
  return `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
}

export function valueOrDash(value?: string) {
  return value && value.trim() ? value : '-'
}

export function valueWithKgOrDash(value?: string) {
  return value && value.trim() ? `${value} kg` : '-'
}

export function parseFertilizerAmount(value?: string) {
  if (!value) return null
  const parsed = Number(value.replace(/,/g, '').trim())
  return Number.isFinite(parsed) ? parsed : null
}

export function formatFertilizerAmount(value: number) {
  // 10kg 이상은 소수 첫째 자리까지(66.62 → 66.6) — 저울·포대 단위에서 둘째 자리는 의미가 없다
  const maximumFractionDigits = Math.abs(value) >= 10 ? 1 : 2
  return value.toLocaleString('ko-KR', { maximumFractionDigits })
}

export function amountText(value: number | null | undefined) {
  return value === null || value === undefined ? '-' : `${formatFertilizerAmount(value)} kg`
}

export function convertAreaToTenAre(value: string, unit: AreaUnit) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue) || numericValue <= 0) return null

  if (unit === 'are') return numericValue / 10
  if (unit === 'm2') return numericValue / 1000
  if (unit === 'pyeong') return (numericValue * 3.305785) / 1000
  return numericValue * 10
}

export function formatAreaLabel(value: string, unit: AreaUnit) {
  const numericValue = Number(value)
  if (!Number.isFinite(numericValue) || numericValue <= 0) return '면적 미입력'
  return `${numericValue.toLocaleString('ko-KR')} ${AREA_UNIT_LABELS[unit]}`
}

export function scalePrescriptionRows(rows: { label: string; value?: string }[], factor: number | null) {
  return rows.map((row) => {
    const amount = parseFertilizerAmount(row.value)
    return {
      label: row.label,
      value: amount === null || factor === null ? undefined : formatFertilizerAmount(amount * factor),
    }
  })
}

export function getProductPreset(kind: NutrientKind, code: string) {
  return PRODUCT_FERTILIZER_PRESETS[kind].find((preset) => preset.code === code) || PRODUCT_FERTILIZER_PRESETS[kind][0]
}

export function getProductContentPercent(kind: NutrientKind, code: string, customPercent: number) {
  if (code === 'custom') return customPercent
  return getProductPreset(kind, code).contentPercent
}

export function calculateProductAmount(requiredAmount?: string, contentPercent?: number, factor: number | null = 1) {
  const nutrientAmount = parseFertilizerAmount(requiredAmount)
  if (nutrientAmount === null || factor === null || !contentPercent || contentPercent <= 0) return undefined
  return formatFertilizerAmount((nutrientAmount * factor * 100) / contentPercent)
}

export function calculateProductAmountFromNutrient(nutrientAmount: number | null, contentPercent?: number) {
  if (nutrientAmount === null || !contentPercent || contentPercent <= 0) return undefined
  return formatFertilizerAmount((nutrientAmount * 100) / contentPercent)
}

export function getOrganicMaterialPreset(code: string) {
  return ORGANIC_MATERIAL_PRESETS.find((preset) => preset.code === code) || ORGANIC_MATERIAL_PRESETS[0]
}

export function getOrganicMaterialContent(preset: OrganicMaterialPreset, code: string, customN: number, customP: number, customK: number) {
  if (code !== 'custom') return { n: preset.nPercent, p: preset.pPercent, k: preset.kPercent }
  return { n: customN, p: customP, k: customK }
}

export function calculateOrganicNutrientCredit(amountValue: string, contentPercent: number, availabilityPercent: number) {
  const amount = Number(amountValue)
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(contentPercent) || contentPercent < 0 || !Number.isFinite(availabilityPercent) || availabilityPercent < 0) return null
  return amount * (contentPercent / 100) * (availabilityPercent / 100)
}

export function calculateNutrientTotal(pre?: string, post?: string, factor: number | null = 1) {
  if (factor === null) return null
  const preAmount = parseFertilizerAmount(pre)
  const postAmount = parseFertilizerAmount(post)
  if (preAmount === null && postAmount === null) return null
  return ((preAmount || 0) + (postAmount || 0)) * factor
}

export function calculateRemainingNutrient(required: number | null, credit: number | null) {
  if (required === null || credit === null) return null
  return Math.max(required - credit, 0)
}

export function formatBlendedContent(content: NutrientAmounts) {
  return `N ${formatFertilizerAmount(content.n)}% · P₂O₅ ${formatFertilizerAmount(content.p)}% · K₂O ${formatFertilizerAmount(content.k)}%`
}

export function formatBlendAmount(value: number) {
  if (value <= 0) return '0 (투입 보류)'
  return `${formatFertilizerAmount(value)} kg`
}

export function formatOptionalAmount(value: number | null | undefined) {
  return value === null || value === undefined ? undefined : formatFertilizerAmount(value)
}

export function formatRemainingAmount(required: number | null, credit: number | null) {
  if (required === null || credit === null) return undefined
  const remaining = required - credit
  if (remaining > 0) return formatFertilizerAmount(remaining)
  return `0 (초과 ${formatFertilizerAmount(Math.abs(remaining))})`
}

export function todayInputValue() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function addDaysToDate(value: string, days: number) {
  if (!value) return null
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return null
  date.setDate(date.getDate() + days)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

export function formatScheduleDate(value: string | null) {
  if (!value) return '기준일 입력 필요'
  const date = new Date(`${value}T00:00:00`)
  if (Number.isNaN(date.getTime())) return '기준일 입력 필요'
  return date.toLocaleDateString('ko-KR', { month: 'short', day: 'numeric' })
}

/** 심는 날을 아직 안 고른 처방의 기준일 — 오늘부터 3주 뒤. 그래야 '퇴비 섞기(심기 3~2주 전)'가 이미 지난 날로 나오지 않는다 */
export function defaultPlantingDate() {
  return addDaysToDate(todayInputValue(), 21) ?? todayInputValue()
}

/** 이 일정 칸(심는 날 기준 from~to일)이 오늘 이미 끝났는가 */
export function schedulePassed(startDate: string, to: number, today = todayInputValue()) {
  const end = addDaysToDate(startDate, to)
  return Boolean(end && end < today)
}

export function schedulePeriod(startDate: string, from: number, to?: number) {
  const fromLabel = formatScheduleDate(addDaysToDate(startDate, from))
  if (to === undefined || from === to) return fromLabel
  return `${fromLabel} ~ ${formatScheduleDate(addDaysToDate(startDate, to))}`
}

export function productLabel(kind: NutrientKind, code: string, contentPercent: number) {
  const preset = getProductPreset(kind, code)
  if (code === 'custom') return `${preset.name} ${formatFertilizerAmount(contentPercent)}%`
  return `${preset.name} (${preset.contentLabel})`
}
