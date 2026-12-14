// 필지 대시보드 자료 받기 — 같은 지역·같은 품목은 한 번만 받는다(화면 사이를 오가도 10분 동안 다시 안 받음).
import { useEffect, useState } from 'react'
import { fetchSoilScore, fetchWeather, fetchWeatherWarnings } from '@/api/dashboard'
import { fetchPriceDaily, fetchPriceEco, fetchPriceTrend, type PriceDailyItem, type PriceEcoItem, type PriceTrendItem } from '@/api/dashboard/price'
import type { FarmSoilRegion, FarmWeatherRegion } from '@/lib/farm-store'
import { weatherLabel } from '@/lib/farm-store'
import { parcelsFrom, type SoilParcel } from '@/lib/soil-parcels'
import { readParcelCrops, seriesKey, writeParcelCrop, type ParcelCrop, type PriceSeriesRef } from '@/lib/parcel-dashboard'
import type { WeatherAll } from '@/types/dashboard'
import { summarizeActiveWarnings, type ActiveWarningSummary } from '@/lib/weather-advisory-rules'

const TTL_MS = 10 * 60 * 1000
const cache = new Map<string, { at: number; promise: Promise<unknown> }>()

function cached<T>(key: string, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL_MS) return hit.promise as Promise<T>
  const promise = load().catch((error) => { cache.delete(key); throw error })
  cache.set(key, { at: Date.now(), promise })
  return promise
}

export type Loadable<T> = { status: 'idle' } | { status: 'loading' } | { status: 'ok'; data: T } | { status: 'error' }

function useLoad<T>(key: string | null, load: () => Promise<T | null>): Loadable<T> {
  const [state, setState] = useState<{ key: string; value: Loadable<T> } | null>(null)
  useEffect(() => {
    if (!key) return
    let cancelled = false
    cached(key, load)
      .then((data) => { if (!cancelled) setState({ key, value: data == null ? { status: 'error' } : { status: 'ok', data } }) })
      .catch(() => { if (!cancelled) setState({ key, value: { status: 'error' } }) })
    return () => { cancelled = true }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!key) return { status: 'idle' }
  if (!state || state.key !== key) return { status: 'loading' }
  return state.value
}

export function useFarmWeather(region: FarmWeatherRegion | null) {
  return useLoad<WeatherAll>(region ? `wx:${weatherLabel(region)}:${region.forecastArea}` : null, async () => {
    const data = await fetchWeather(region!)
    return data.status === 'ok' ? data : null
  })
}

/** 그 시군구에 지금 발효 중인 특보 — 기상 화면과 같은 방제 판단('○○주의보 발효')이 필지 화면에도 나오게 */
export function useFarmWarnings(region: FarmWeatherRegion | null) {
  return useLoad<{ active: ActiveWarningSummary | null }>(region ? `warn:${region.sido}:${region.sigungu}` : null, async () => {
    const warnings = await fetchWeatherWarnings({ sido: region!.sido, sigungu: region!.sigungu })
    return { active: summarizeActiveWarnings(warnings) }
  })
}

export function useRegionSoil(region: FarmSoilRegion | null) {
  return useLoad<SoilParcel[]>(region ? `soil:${region.code}` : null, async () => {
    const res = await fetchSoilScore(region!.code, { fetchAll: true })
    return res.status === 'error' ? null : parcelsFrom(res.items ?? [], region!.label)
  })
}

/** 지번이 같은 필지 — 같은 지번에 논·밭 둘이면 밭(시세 작물은 대개 밭) 먼저 */
export function soilParcelFor(parcels: SoilParcel[], lot: string): SoilParcel | null {
  const same = parcels.filter((p) => p.lot === lot)
  return same.find((p) => p.exam_type.includes('밭')) ?? same[0] ?? null
}

export function usePriceDaily() {
  return useLoad<PriceDailyItem[]>('price:daily', async () => {
    const res = await fetchPriceDaily()
    return res.status === 'error' ? null : res.items ?? []
  })
}

export function usePriceEco() {
  return useLoad<PriceEcoItem[]>('price:eco', async () => {
    const res = await fetchPriceEco()
    return res.status === 'error' ? null : res.items ?? []
  })
}

export function usePriceTrend(ref: PriceSeriesRef | null) {
  return useLoad<PriceTrendItem | null>(ref ? `price:trend:${seriesKey(ref)}` : null, async () => {
    const res = await fetchPriceTrend({ itemCode: ref!.item_code, kindCode: ref!.kind_code, rankCode: ref!.rank_code })
    if (res.status === 'error') return null
    return res.items?.find((item) => seriesKey(item) === seriesKey(ref!)) ?? res.items?.[0] ?? null
  })
}

/** 필지별 작물 — 다른 탭에서 바꿔도 따라간다 */
export function useParcelCrops() {
  const [crops, setCrops] = useState<Record<string, ParcelCrop>>(() => readParcelCrops())
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === 'orfa.parcelCrops') setCrops(readParcelCrops()) }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
  return { crops, setCrop: (key: string, crop: ParcelCrop | null) => setCrops(writeParcelCrop(key, crop)) }
}
