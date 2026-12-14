// 토양 필지 — 토양 검정 화면의 필지 목록·지번 찾기·측정값 표시용 순수 계산.
// 적정 범위·상태는 soil-field-display(농촌진흥청 고시 토지이용별 적정 범위), 점수는 백엔드 soil_scoring 값을 그대로 쓴다.
import type { SoilItem } from '@/types/dashboard'
import { makeSoilFieldCoreMetrics, type SoilFieldCoreMetric } from './soil-field-display'
import { groupLatestSoilItemsByField, matchesSoilFieldSearch, normalizeSoilFieldSearchText, type SoilFieldDisplayItem } from './soil-field-search'

export type SoilParcel = SoilFieldDisplayItem<SoilItem> & { lot: string }

/** 주소에서 리 이름을 뗀 지번('1062-2', '산 12') */
export function lotOf(address: string, regionLabel: string) {
  const rest = address.startsWith(regionLabel) ? address.slice(regionLabel.length) : address
  return rest.trim() || address
}

function lotSortKey(lot: string) {
  const m = lot.match(/^(산\s*)?(\d+)(?:-(\d+))?/)
  if (!m) return [9, 0, 0] as const
  return [m[1] ? 1 : 0, Number(m[2]), Number(m[3] ?? 0)] as const
}

/** 필지별 가장 최근 검정(과거 검정은 이력으로) — 지번 순 */
export function parcelsFrom(items: SoilItem[], regionLabel: string): SoilParcel[] {
  return groupLatestSoilItemsByField(items)
    .map((item) => ({ ...item, lot: lotOf(item.address, regionLabel) }))
    .sort((a, b) => {
      const ka = lotSortKey(a.lot)
      const kb = lotSortKey(b.lot)
      return ka[0] - kb[0] || ka[1] - kb[1] || ka[2] - kb[2] || a.exam_type.localeCompare(b.exam_type, 'ko')
    })
}

export function parcelKey(parcel: Pick<SoilParcel, 'lot' | 'exam_type'>) {
  return `${parcel.lot}|${parcel.exam_type}`
}

/** 지번 찾기 — 딱 맞는 필지(같은 지번 논·밭 둘이면 둘 다) 먼저, 그 다음 지번에 입력이 들어간 필지 */
export function findLots(parcels: SoilParcel[], query: string) {
  const q = normalizeSoilFieldSearchText(query).replace(/번지$/, '')
  if (!q) return { exact: [] as SoilParcel[], list: parcels }
  const exact = parcels.filter((p) => normalizeSoilFieldSearchText(p.lot) === q)
  const partial = parcels.filter((p) => !exact.includes(p) && matchesSoilFieldSearch({ ...p, address: p.lot }, query))
  return { exact, list: [...exact, ...partial] }
}

/** 찾는 지번이 없을 때 본번이 가까운 지번 */
export function nearLots(parcels: SoilParcel[], query: string, limit = 6) {
  const n = Number.parseInt(query.replace(/^산\s*/, '').replace(/\D.*$/, ''), 10)
  if (!Number.isFinite(n)) return []
  const seen = new Set<string>()
  return parcels
    .map((p) => ({ p, d: Math.abs((Number.parseInt(p.lot.replace(/^산\s*/, ''), 10) || 1e9) - n) }))
    .sort((a, b) => a.d - b.d)
    .map((x) => x.p)
    .filter((p) => (seen.has(p.lot) ? false : (seen.add(p.lot), true)))
    .slice(0, limit)
}

/** 측정값 — 제공처 값 그대로(끝 0만 뺌, 소수 셋째 자리까지). '0.367'이 '0.4'로 보이지 않게 */
export function soilValueText(value?: string | null) {
  if (!value || value === '-') return '–'
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? `${Math.round(n * 1000) / 1000}` : '–'
}

/** 적정 범위 글 — soil-field-display 설정값에서 만든다 */
export function soilRangeText(metric: SoilFieldCoreMetric) {
  const r = metric.range
  const unit = metric.unit ? ` ${metric.unit}` : ''
  // 고시 표의 자릿수대로: pH·EC 소수 첫째, 칼륨 소수 둘째 자리
  const f = (n: number) => (metric.key === 'acid' || metric.key === 'elcd' ? n.toFixed(1) : metric.key === 'k' ? n.toFixed(2) : `${n}`)
  if (r.optimalHigh >= r.max) return `${f(r.optimalLow)} 이상${unit}`
  if (r.openLow ?? r.optimalLow <= r.min) return `${f(r.optimalHigh)} 이하${unit}`
  return `${f(r.optimalLow)}~${f(r.optimalHigh)}${unit}`
}

export const isOffRange = (metric: SoilFieldCoreMetric) => metric.status === 'low' || metric.status === 'high'

/** 벗어난 항목이 없을 때의 한 줄 — 자료 없는 항목을 '적정'으로 세지 않는다 */
export function soilAllClearText(metrics: SoilFieldCoreMetric[], basis: string) {
  const missing = metrics.filter((metric) => metric.status === 'no_data')
  if (missing.length === metrics.length) return '핵심 항목의 검정값이 없습니다'
  if (missing.length) return `측정된 ${metrics.length - missing.length}개 항목이 모두 ${basis} 적정 범위입니다(${missing.map(metricName).join('·')} 자료 없음)`
  return `핵심 ${metrics.length}개 항목이 모두 ${basis} 적정 범위입니다`
}

export function offRangeMetrics(item: SoilItem) {
  return makeSoilFieldCoreMetrics(item).filter(isOffRange)
}

/** 화면 이름 — 흙 속 K는 '칼륨'(지도·채팅과 같게). 비료 성분 K₂O는 '칼리'로 따로 쓴다 */
export function metricName(metric: Pick<SoilFieldCoreMetric, 'key' | 'label'>) {
  return metric.key === 'k' ? '칼륨' : metric.label
}
