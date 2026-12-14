// 필지 대시보드(2026-11 형님 지시 — 판매자 관리 화면처럼 '등록한 필지 목록 → 필지 하나의 대시보드').
// 화면이 쓰는 순수 계산만 둔다: 필지 목록 펴기, 필지별 작물 저장, 작물 → 시세 품목 찾기, 시세 요약, 일지 거르기.
import type { Farm } from './farm-store'
import type { FarmDiaryRecord } from './diary-records'

export type ParcelRef = { farm: Farm; lot: string; key: string; label: string }

export function parcelKeyOf(farmId: string, lot: string) {
  return `${farmId}|${lot}`
}

/** 일지 '필지·지역' 칸과 화면 머리에 쓰는 이름 — '회곡리 576' */
export function parcelLabel(farm: Pick<Farm, 'name'>, lot: string) {
  return `${farm.name} ${lot}`
}

export function parcelHref(farmId: string, lot: string) {
  return `/farm/${encodeURIComponent(farmId)}/${encodeURIComponent(lot)}`
}

/** 내 농장마다 담은 필지(지번)를 한 줄씩 — 농장 순서, 그 안은 담은 순서 */
export function listParcels(farms: Farm[]): ParcelRef[] {
  return farms.flatMap((farm) => farm.lots.map((lot) => ({ farm, lot, key: parcelKeyOf(farm.id, lot), label: parcelLabel(farm, lot) })))
}

export function findParcel(farms: Farm[], farmId: string, lot: string): ParcelRef | null {
  return listParcels(farms).find((p) => p.farm.id === farmId && p.lot === lot) ?? null
}

// ── 필지별 작물(이 기기 브라우저에만) ──────────────────────────────

export type PriceSeriesRef = { item_code: string; kind_code: string; rank_code: string }
/** 흙토람 작물 코드(비료 처방) + 고른 시세 품목 */
export type ParcelCrop = { code: string; name: string; category: string; price?: PriceSeriesRef | null }

export const PARCEL_CROPS_KEY = 'orfa.parcelCrops'

function cleanCrop(value: unknown): ParcelCrop | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const code = typeof v.code === 'string' ? v.code.trim().slice(0, 10) : ''
  const name = typeof v.name === 'string' ? v.name.trim().slice(0, 40) : ''
  if (!code || !name) return null
  const p = v.price && typeof v.price === 'object' ? (v.price as Record<string, unknown>) : null
  const price = p && typeof p.item_code === 'string' && typeof p.kind_code === 'string' && typeof p.rank_code === 'string'
    ? { item_code: p.item_code, kind_code: p.kind_code, rank_code: p.rank_code }
    : null
  return { code, name, category: typeof v.category === 'string' ? v.category.slice(0, 20) : '', price }
}

export function readParcelCrops(storage: Pick<Storage, 'getItem'> | null = safeStorage()): Record<string, ParcelCrop> {
  try {
    const raw = storage?.getItem(PARCEL_CROPS_KEY)
    const parsed = raw ? (JSON.parse(raw) as unknown) : null
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const out: Record<string, ParcelCrop> = {}
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      const crop = cleanCrop(value)
      if (crop) out[key] = crop
    }
    return out
  } catch {
    return {}
  }
}

export function writeParcelCrop(key: string, crop: ParcelCrop | null, storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()) {
  const all = readParcelCrops(storage)
  if (crop) all[key] = crop
  else delete all[key]
  try { storage?.setItem(PARCEL_CROPS_KEY, JSON.stringify(all)) } catch { /* 저장 공간이 없으면 이번 화면에서만 */ }
  return all
}

function safeStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage } catch { return null }
}

// ── 작물 → 시세 품목 ─────────────────────────────────────────────

/** '고추(노지)' → '고추', '양파(봄재배, 화산회토)' → '양파' */
export function cropBaseName(name: string) {
  return name.replace(/\(.*?\)/g, '').replace(/\s+/g, '').trim()
}

/** 흙토람 작물 이름과 KAMIS 품목 이름이 다른 것 — 앞쪽이 먼저 고른다 */
const PRICE_NAME_ALIASES: Record<string, string[]> = {
  벼: ['쌀'], 밭벼: ['쌀'], 찰벼: ['찹쌀'],
  마늘: ['깐마늘(국산)'],
  고추: ['붉은고추', '풋고추', '건고추'], 꽈리고추: ['풋고추'],
  대파: ['파'], 쪽파: ['파'],
  배추: ['배추', '알배기배추'], 얼갈이배추: ['얼갈이배추'],
  호박: ['호박'], 애호박: ['호박'], 단호박: ['호박'], 주키니호박: ['호박'],
  잎들깨: ['깻잎'], 들깨: ['깻잎'],
  콩: ['콩'], 서리태콩: ['콩'], 대두: ['콩'],
  알타리무: ['무'], 시래기용무: ['무'],
  보리: ['보리쌀', '보리'], 맥주보리: ['보리쌀'],
  양상추: ['양상추'],
}

export function priceNamesFor(cropName: string): string[] {
  const base = cropBaseName(cropName)
  return PRICE_NAME_ALIASES[base] ?? [base]
}

/** 작물에 맞는 시세 품목 — 이름 순서(별칭 앞쪽 먼저), 같은 이름 안에서는 상품 먼저 */
export function matchPriceItems<T extends { name: string; rank?: string; grade?: string }>(cropName: string, items: T[]): T[] {
  const names = priceNamesFor(cropName)
  return items
    .filter((item) => names.includes(item.name))
    .sort((a, b) => names.indexOf(a.name) - names.indexOf(b.name) || rankOrder(a) - rankOrder(b))
}

function rankOrder(item: { rank?: string; grade?: string }) {
  const r = item.rank ?? item.grade ?? ''
  return r === '상품' || r === '유기농' ? 0 : r === '중품' || r === '무농약' ? 1 : 2
}

export function seriesKey(ref: PriceSeriesRef) {
  return `${ref.item_code}|${ref.kind_code}|${ref.rank_code}`
}

export type PriceSummary = { latest: number; latestDate: string; base: number | null; baseDate: string | null; changePct: number | null }

function daysBefore(date: string, days: number) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() - days)
  return d.toISOString().slice(0, 10)
}

/** 마지막 값과 그보다 days일 이상 앞선 마지막 값(일주일 전 대비) */
export function priceSummary(points: { date: string; price: number }[], days = 7): PriceSummary | null {
  const valid = points.filter((p) => Number.isFinite(p.price) && p.price > 0).sort((a, b) => a.date.localeCompare(b.date))
  const last = valid.at(-1)
  if (!last) return null
  const cutoff = daysBefore(last.date, days)
  const base = [...valid].reverse().find((p) => p.date <= cutoff) ?? null
  const changePct = base ? Math.round(((last.price - base.price) / base.price) * 1000) / 10 : null
  return { latest: last.price, latestDate: last.date, base: base?.price ?? null, baseDate: base?.date ?? null, changePct }
}

/** 기온 글 — '11' → '11°' (값이 없으면 '–') */
export function degree(value?: string | number | null) {
  const n = Number(value)
  return value === null || value === undefined || value === '' || !Number.isFinite(n) ? '–' : `${Math.round(n * 10) / 10}°`
}

export function wonText(value: number) {
  return `${Math.round(value).toLocaleString('ko-KR')}원`
}

export function parsePriceText(value?: string | null) {
  const n = Number(String(value ?? '').replace(/,/g, ''))
  return Number.isFinite(n) && n > 0 ? n : null
}

// ── 영농 일지 ───────────────────────────────────────────────────

/** 이 필지 기록 — '필지·지역' 칸에 필지 이름(회곡리 576)이 들어간 것, 최근 날짜 먼저 */
export function diaryForParcel(records: FarmDiaryRecord[], label: string): FarmDiaryRecord[] {
  const want = label.replace(/\s+/g, '')
  return records
    .filter((r) => r.fieldRegion.replace(/\s+/g, '').includes(want))
    .sort((a, b) => b.workDate.localeCompare(a.workDate) || b.createdAt.localeCompare(a.createdAt))
}

/** '20261109' → '2026-11-09'(이미 ISO면 그대로) */
export function isoDate(date: string) {
  const m = /^(\d{4})(\d{2})(\d{2})$/.exec(date.trim())
  return m ? `${m[1]}-${m[2]}-${m[3]}` : date
}

/** '20230504' → '2023.5.4' */
export function dotDate(date: string) {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(date.trim())
  return m ? `${m[1]}.${Number(m[2])}.${Number(m[3])}` : date
}

/** 날짜 'YYYY-MM-DD'(또는 YYYYMMDD) → '11/9(월)' */
export function shortDate(date: string) {
  const d = new Date(`${isoDate(date)}T00:00:00`)
  if (Number.isNaN(d.getTime())) return date
  return `${d.getMonth() + 1}/${d.getDate()}(${'일월화수목금토'[d.getDay()]})`
}
