import type { SoilItem } from '../types/dashboard'

export type SoilFieldMetricKey = 'acid' | 'om' | 'elcd' | 'vldpha' | 'k'
export type SoilFieldStatus = 'optimal' | 'low' | 'high' | 'no_data'

export type SoilMetricRange = {
  min: number
  max: number
  optimalLow: number
  optimalHigh: number
  /** 아래 끝이 없는 범위(EC '2.0 이하') — optimalLow는 막대를 그리려고 눈금 끝을 넣어 둔 값일 뿐이다 */
  openLow?: boolean
}

export type SoilFieldCoreMetric = {
  key: SoilFieldMetricKey
  label: string
  unit: string
  value: string
  valueLabel: string
  numericValue: number | null
  status: SoilFieldStatus
  statusLabel: string
  score: number | null
  toneClass: string
  ariaLabel: string
  range: SoilMetricRange
  markerPercent: number | null
  optimalStartPercent: number
  optimalEndPercent: number
  actionHint: string | null
}

export const SOIL_FIELD_STATUS_LABELS: Record<SoilFieldStatus, string> = {
  optimal: '적정',
  low: '낮음',
  high: '높음',
  no_data: '자료 없음',
}

const SOIL_FIELD_STATUS_TONE_CLASSES: Record<SoilFieldStatus, string> = {
  optimal: 'border-[var(--orfa-brand-soft)] bg-[var(--orfa-brand-soft)] text-[var(--orfa-brand-deep)]',
  low: 'border-[var(--orfa-warning-line)] bg-[var(--orfa-warning-soft)] text-[var(--orfa-warning)]',
  high: 'border-[var(--orfa-danger-line)] bg-[var(--orfa-danger-soft)] text-[var(--orfa-danger)]',
  no_data: 'border-slate-200 bg-slate-50 text-slate-500',
}

export const SOIL_ACTION_HINTS: Record<SoilFieldMetricKey, Partial<Record<SoilFieldStatus, string>>> = {
  acid: {
    low: '석회로 산도 교정',
    high: '석회 시용 자제',
  },
  om: {
    low: '퇴비·녹비 보완',
    high: '유기물 투입량 유지·관찰',
  },
  elcd: {
    high: '관수로 염류 세척',
  },
  vldpha: {
    low: '인산질 비료·퇴비 보완',
    high: '인산질 비료는 줄이기',
  },
  k: {
    low: '칼리질 비료 보완',
    high: '칼리질 비료 줄이기',
  },
}

/** 적정 범위 표의 구분 — 토양검정의 토지이용(검정 유형)에서 고른다 */
export type SoilLandUse = 'paddy' | 'upland' | 'orchard' | 'facility'

export const SOIL_LAND_USE_LABELS: Record<SoilLandUse, string> = {
  paddy: '논 토양',
  upland: '밭 토양',
  orchard: '과수원 토양',
  facility: '시설재배지 토양',
}

/** 적정 범위의 근거 — 원문 표를 열어 옮긴 값(2026-11-16 확인). ORFA 점수표(backend soil_scoring.py)와는 다른 기준이다. */
export const SOIL_OPTIMAL_RANGE_SOURCE = {
  organization: '농촌진흥청 고시',
  title: '농업자원과 농업환경의 실태조사 및 평가 기준',
  table: '별표 4 조사 항목별 실태조사·평가기준 — 1. 토양 화학성',
  url: 'https://www.law.go.kr/행정규칙/농업자원과농업환경의실태조사및평가기준',
} as const

type OptimalBound = { low: number | null; high: number }

/** 별표 4 '적정 범위' 줄(CEC 분석값이 없을 때 쓰는 줄). EC는 '2.0 이하'만 있어 아래 끝이 없다. */
const SOIL_OPTIMAL_RANGES: Record<SoilLandUse, Record<SoilFieldMetricKey, OptimalBound>> = {
  paddy: { acid: { low: 5.5, high: 6.5 }, om: { low: 20, high: 30 }, elcd: { low: null, high: 2.0 }, vldpha: { low: 80, high: 120 }, k: { low: 0.2, high: 0.3 } },
  upland: { acid: { low: 6.0, high: 7.0 }, om: { low: 20, high: 30 }, elcd: { low: null, high: 2.0 }, vldpha: { low: 300, high: 550 }, k: { low: 0.5, high: 0.8 } },
  orchard: { acid: { low: 6.0, high: 7.0 }, om: { low: 20, high: 30 }, elcd: { low: null, high: 2.0 }, vldpha: { low: 300, high: 550 }, k: { low: 0.5, high: 0.8 } },
  facility: { acid: { low: 6.0, high: 7.0 }, om: { low: 25, high: 35 }, elcd: { low: null, high: 2.0 }, vldpha: { low: 300, high: 550 }, k: { low: 0.5, high: 0.8 } },
}

/** 범위 막대의 양 끝(그림용 눈금 — 판단 기준이 아니다). 논은 인산·칼륨 적정 범위가 낮아 눈금을 줄인다. */
const SOIL_BAR_SCALE: Record<SoilFieldMetricKey, (use: SoilLandUse) => [number, number]> = {
  acid: () => [4.5, 8.0],
  om: () => [0, 60],
  elcd: () => [0, 4],
  vldpha: (use) => (use === 'paddy' ? [0, 300] : [0, 1100]),
  k: (use) => (use === 'paddy' ? [0, 1] : [0, 2]),
}

/** 별표 4에 구분이 있는 검정 유형 — 그 밖(임야·기타·간척지·빈 값)은 가까운 구분의 범위를 '참고'로만 보여 준다 */
const SOIL_EXACT_LAND_USES = new Set(['논', '밭', '과수원', '시설재배지'])

export function isSoilLandUseInTable(examType?: string | null) {
  return SOIL_EXACT_LAND_USES.has((examType ?? '').trim())
}

/** 검정 유형 글자 → 적정 범위 구분. 임야·기타처럼 표에 없는 유형은 밭 토양 기준으로 본다(화면에는 '참고'로 적는다). */
export function soilLandUse(examType?: string | null): SoilLandUse {
  const text = examType ?? ''
  if (text.includes('시설')) return 'facility'
  if (text.includes('과수')) return 'orchard'
  if (text.includes('논')) return 'paddy'
  return 'upland'
}

/** '밭 토양' — 적정 범위를 어느 구분으로 봤는지 화면에 적을 때. 표에 없는 유형이면 '밭 토양(참고)' */
export function soilRangeBasisLabel(examType?: string | null) {
  const label = SOIL_LAND_USE_LABELS[soilLandUse(examType)]
  return isSoilLandUseInTable(examType) ? label : `${label}(참고)`
}

/** 표에 없는 유형일 때 덧붙이는 한 줄 — 없으면 null */
export function soilRangeBasisNote(examType?: string | null) {
  if (isSoilLandUseInTable(examType)) return null
  const name = (examType ?? '').trim()
  const label = SOIL_LAND_USE_LABELS[soilLandUse(examType)]
  return `${name ? `‘${name}’ 유형은` : '토지이용이 적혀 있지 않은 필지는'} 고시에 구분이 없어 ${label} 범위를 참고로 보여 줍니다.`
}

export type SoilExtraKey = 'ca' | 'mg' | 'vldsia'

/** 별표 4의 나머지 항목 범위 — 글로만 보여 주고 적정·부족 판정은 하지 않는다.
 *  칼슘 5.0~6.0·마그네슘 1.5~2.0 cmol+/kg는 네 구분 모두 같고, 유효규산(157 mg/kg 이상)은 논에만 있다. */
export function soilExtraRangeText(key: SoilExtraKey, examType?: string | null): string | null {
  if (key === 'ca') return '5.0~6.0'
  if (key === 'mg') return '1.5~2.0'
  return soilLandUse(examType) === 'paddy' ? '157 이상' : null
}

export function soilOptimalRange(key: SoilFieldMetricKey, examType?: string | null): SoilMetricRange {
  const use = soilLandUse(examType)
  const [min, max] = SOIL_BAR_SCALE[key](use)
  const bound = SOIL_OPTIMAL_RANGES[use][key]
  return { min, max, optimalLow: bound.low ?? min, optimalHigh: bound.high, openLow: bound.low === null }
}

/** 측정값이 적정 범위의 어디인지 — 경계값은 적정 */
export function soilRangeStatus(value: number | null, range: SoilMetricRange): SoilFieldStatus {
  if (value === null || !Number.isFinite(value)) return 'no_data'
  if (!range.openLow && value < range.optimalLow) return 'low'
  if (value > range.optimalHigh) return 'high'
  return 'optimal'
}

const SOIL_FIELD_METRIC_CONFIG: Record<SoilFieldMetricKey, {
  label: string
  unit: string
  statusLabels: Record<SoilFieldStatus, string>
}> = {
  acid: {
    label: 'pH',
    unit: '',
    statusLabels: { optimal: '적정', low: '낮음', high: '높음', no_data: '자료 없음' },
  },
  om: {
    label: '유기물',
    unit: 'g/kg',
    statusLabels: { optimal: '적정', low: '부족', high: '높음', no_data: '자료 없음' },
  },
  elcd: {
    label: 'EC',
    unit: 'dS/m',
    statusLabels: { optimal: '적정', low: '낮음', high: '높음', no_data: '자료 없음' },
  },
  vldpha: {
    label: '유효인산',
    unit: 'mg/kg',
    statusLabels: { optimal: '적정', low: '부족', high: '높음', no_data: '자료 없음' },
  },
  k: {
    label: '칼륨',
    unit: 'cmol+/kg',
    statusLabels: { optimal: '적정', low: '부족', high: '높음', no_data: '자료 없음' },
  },
}

function coerceStatus(value?: string): SoilFieldStatus {
  if (value === 'optimal' || value === 'low' || value === 'high' || value === 'no_data') return value
  return 'no_data'
}

function clampPercent(value: number) {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function toRangePercent(value: number, range: SoilMetricRange) {
  const denominator = range.max - range.min
  if (denominator <= 0) return 0
  return clampPercent(((value - range.min) / denominator) * 100)
}

export function formatSoilExamDate(value?: string) {
  return value && value.length >= 8
    ? `${value.slice(0, 4)}-${value.slice(4, 6)}-${value.slice(6, 8)}`
    : '-'
}

export function formatSoilMetricValue(value?: string) {
  if (!value || value === '-') return '-'
  const num = parseFloat(value)
  return Number.isFinite(num) ? num.toFixed(1) : '-'
}

export function formatSoilOverallScore(score?: number | null) {
  if (score === null || score === undefined || !Number.isFinite(score)) return '-'
  return `${score.toLocaleString('ko-KR', { maximumFractionDigits: 1 })}점`
}

export function getSoilStatusLabel(key: SoilFieldMetricKey, status: string) {
  const normalizedStatus = coerceStatus(status)
  return SOIL_FIELD_METRIC_CONFIG[key].statusLabels[normalizedStatus] || SOIL_FIELD_STATUS_LABELS[normalizedStatus]
}

export function getSoilStatusToneClass(status: string) {
  return SOIL_FIELD_STATUS_TONE_CLASSES[coerceStatus(status)]
}

export function getSoilActionHint(key: SoilFieldMetricKey, status: SoilFieldStatus) {
  return SOIL_ACTION_HINTS[key][status] || null
}

/** 필지의 핵심 5개 항목 — 상태(적정·낮음·높음)는 농촌진흥청 고시의 토지이용별 적정 범위로 판단하고,
 *  score는 백엔드 ORFA 점수표 값을 그대로 싣는다(점수 기준은 적정 범위와 다르다 — 화면에서 이름을 나눠 쓴다). */
export function makeSoilFieldCoreMetrics(item: SoilItem): SoilFieldCoreMetric[] {
  return (Object.keys(SOIL_FIELD_METRIC_CONFIG) as SoilFieldMetricKey[]).map((key) => {
    const config = SOIL_FIELD_METRIC_CONFIG[key]
    const scoreInfo = item.field_scores?.[key]
    const rawValue = item[key]
    const parsedValue = scoreInfo?.value ?? (rawValue && rawValue !== '-' ? parseFloat(rawValue) : null)
    const numericValue = typeof parsedValue === 'number' && Number.isFinite(parsedValue) ? parsedValue : null
    const range = soilOptimalRange(key, item.exam_type)
    const rangeStatus = soilRangeStatus(numericValue, range)
    // 유기물은 고시 범위(20~30, 시설 25~35)를 넘어도 '높음'으로 경고하지 않는다(2026-11-18 형님 결정) — '충분'으로 적는다
    const organicPlenty = key === 'om' && rangeStatus === 'high'
    const status: SoilFieldStatus = organicPlenty ? 'optimal' : rangeStatus
    const formattedValue = formatSoilMetricValue(rawValue)
    const valueLabel = config.unit && formattedValue !== '-'
      ? `${formattedValue} ${config.unit}`
      : formattedValue
    const statusLabel = organicPlenty ? '충분' : getSoilStatusLabel(key, status)

    return {
      key,
      label: config.label,
      unit: config.unit,
      value: formattedValue,
      valueLabel,
      numericValue,
      status,
      statusLabel,
      score: scoreInfo?.score ?? null,
      toneClass: getSoilStatusToneClass(status),
      ariaLabel: `${config.label} 핵심 상태 ${valueLabel}, ${statusLabel}`,
      range,
      markerPercent: numericValue === null ? null : toRangePercent(numericValue, range),
      optimalStartPercent: toRangePercent(range.optimalLow, range),
      optimalEndPercent: toRangePercent(range.optimalHigh, range),
      actionHint: getSoilActionHint(key, status),
    }
  })
}
