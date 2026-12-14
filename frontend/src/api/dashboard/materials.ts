import { apiFetch } from './core'

// ---------- 유기농업자재 공시 카탈로그 ----------

export type MaterialUsage = 'soil' | 'pest'

/** 자재구분 6가지 — 공시번호 `공시-기관-구분-일련`의 구분 숫자(서버가 계산). */
export type MaterialKind = 'soil-amend' | 'crop-growth' | 'soil-crop' | 'disease' | 'insect' | 'disease-insect'

export type OrganicMaterialItem = {
  disclosure_id: string
  disclosure_no: string
  category: string
  material_type: string
  brand_name: string
  registered_at: string
  valid_from: string
  valid_to: string
  price: string
  producer: string
  agency: string
  is_valid: boolean
  usage_type?: string
  material_kind?: MaterialKind | ''
  material_kind_label?: string
  // 만료 전에 미리 갱신되어 원천에는 새 기간(시작일이 미래)만 남은 공시 — 지금도 유효.
  renewed_ahead?: boolean
  // 구세대(연간 CSV) pest 스냅샷 폴백 전용: 유효기간 없이 데이터 기준일(YYYY-MM-DD)만 제공.
  // Grid 일간 스냅샷(2026-07-23~)에서는 pest도 valid_from/valid_to 를 보유한다.
  data_reference_date?: string
  // 국립농산물품질관리원 공시현황에서 해제(기타 상태·목록에 없음)된 공시 — Grid API에는 유효로 남아 있다.
  withdrawn?: boolean
  // 농관원 상세(주성분·사용 방법 등)가 있으면 true — 행을 누르면 상세 창.
  has_detail?: boolean
  ingredients_summary?: string
}

export type MaterialsCatalogResponse = {
  status: string
  data_date: string
  source: string
  scope: string
  usage?: string
  usage_counts?: { soil: number; pest: number }
  kind?: MaterialKind | ''
  kind_counts?: Record<MaterialKind, number>
  total: number
  matched: number
  offset: number
  limit: number
  has_more: boolean
  items: OrganicMaterialItem[]
  display_note?: string
  details_date?: string
}

const MATERIALS_CATALOG_ERROR: MaterialsCatalogResponse = {
  status: 'error', data_date: '', source: '', scope: '', total: 0, matched: 0,
  offset: 0, limit: 0, has_more: false, items: [],
}

export async function fetchMaterialsCatalog(params: { q?: string; validOnly?: boolean; usage?: MaterialUsage | 'all'; kind?: MaterialKind | ''; offset?: number; limit?: number } = {}): Promise<MaterialsCatalogResponse> {
  const sp = new URLSearchParams()
  if (params.q?.trim()) sp.set('q', params.q.trim())
  sp.set('valid_only', String(params.validOnly ?? true))
  sp.set('usage', params.usage ?? 'soil')
  if (params.kind) sp.set('kind', params.kind)
  sp.set('offset', String(params.offset ?? 0))
  sp.set('limit', String(params.limit ?? 30))
  return apiFetch<MaterialsCatalogResponse>(`/api/organic/materials/catalog?${sp}`, MATERIALS_CATALOG_ERROR)
}

// ---------- 공시 상세(국립농산물품질관리원 공시현황 조회) ----------

export type MaterialUsageRow = { crops: string; pests: string; timing: string; amount: string; method: string; note: string }

export type MaterialDetail = {
  key: string
  disclosure_no: string
  kind_label: string
  brand_name: string
  material_name: string
  ingredients: { name: string; percent: string }[]
  usage: MaterialUsageRow[]
  effect_detail: string
  display: string
  registration: string
  precautions: string
  note: string
  insurance: string
  producer: string
  contact: string
  factory_address: string
  agency: string
  registered_at: string
  valid_from: string
  valid_to: string
  price: string
}

export type MaterialDetailResponse = {
  status: 'ok' | 'not_found' | 'error'
  source?: string
  data_date?: string
  has_usage?: boolean
  item?: MaterialDetail
}

export async function fetchMaterialDetail(key: string): Promise<MaterialDetailResponse> {
  return apiFetch<MaterialDetailResponse>(`/api/organic/materials/detail?${new URLSearchParams({ key })}`, { status: 'error' })
}
