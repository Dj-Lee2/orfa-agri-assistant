// 농산물 시세(KAMIS) — 필지 대시보드의 '내 작물 시세' 칸이 쓴다.
// 백엔드 /api/price* 는 국내 수집 스냅샷(없으면 KAMIS 직접)을 그대로 돌려준다.
import { apiFetch, type ApiStatus } from './core'

export type PricePoint = { date: string; price: number }

/** 일별 시세 목록 한 줄(서울 소매) — 품목·품종·등급 묶음 */
export type PriceDailyItem = {
  category: string
  name: string
  kind: string
  rank: string
  item_code: string
  kind_code: string
  rank_code: string
  unit: string
  price_latest: string
  latest_date: string
}

/** 품목별 기간 추이(서울 소매 평균, 최근 90일) */
export type PriceTrendItem = {
  name: string
  kind: string
  rank: string
  item_code: string
  kind_code: string
  rank_code: string
  unit: string
  points: PricePoint[]
}

/** 친환경 주간 평균가(유기농·무농약) */
export type PriceEcoItem = {
  name: string
  kind: string
  unit: string
  grade: string
  item_code: string
  kind_code: string
  grade_code: string
  date: string
  price_avg: string
  points: PricePoint[]
}

type ItemsOf<T> = { status?: ApiStatus; message?: string; items?: T[] }

export async function fetchPriceDaily(): Promise<ItemsOf<PriceDailyItem>> {
  return apiFetch<ItemsOf<PriceDailyItem>>('/api/price', { status: 'error', items: [] })
}

export async function fetchPriceTrend(params: { itemCode: string; kindCode: string; rankCode: string }): Promise<ItemsOf<PriceTrendItem>> {
  const sp = new URLSearchParams({ item_code: params.itemCode, kind_code: params.kindCode, rank_code: params.rankCode })
  return apiFetch<ItemsOf<PriceTrendItem>>(`/api/price/trend?${sp}`, { status: 'error', items: [] })
}

export async function fetchPriceEco(): Promise<ItemsOf<PriceEcoItem>> {
  return apiFetch<ItemsOf<PriceEcoItem>>('/api/price/eco', { status: 'error', items: [] })
}
