// 농업 환경 지도(/map) — 기상 묶음(시군구 대표 격자), 시군구 토양 화학성 통계, 필지별 토양검정.
import type * as GeoJSON from 'geojson'

export type EnvWeatherKey = 'tmp' | 'pcp' | 'reh' | 'wsd'

export type EnvWeatherPoint = {
  id: string
  name: string
  lat: number
  lon: number
  codes: string[]
} & Record<EnvWeatherKey | 'vec' | 'sky' | 'pty', (number | null)[]>

export type EnvWeatherSnapshot = {
  status: 'ok'
  source: string
  base: string
  times: string[]
  extended_from: number | null
  points: EnvWeatherPoint[]
  point_count: number
  expected_points: number
  refreshing?: boolean
}

export type EnvWeatherResponse = EnvWeatherSnapshot | { status: 'preparing'; retry_after: number } | { status: 'error' }

export type SoilMetricKey = 'ph' | 'om' | 'ap' | 'k' | 'ca' | 'mg' | 'si'
export type SoilUseKey = 'paddy' | 'upland' | 'orchard' | 'greenhouse'

export type SoilChemStats = {
  meta: {
    source: string
    source_url: string
    license: string
    collected_at: string
    uses: Record<SoilUseKey, string>
    metrics: Record<SoilMetricKey, { label: string; unit: string; edges: Partial<Record<SoilUseKey, number[]>> }>
  }
  regions: Record<string, { name: string } & Partial<Record<SoilMetricKey, Partial<Record<SoilUseKey, number[]>>>>>
}

export type ParcelProps = {
  id: string
  pnu: string
  land: string
  lot: string
  exam_day: string
  exam_type: string
  acid: number | null
  om: number | null
  vldpha: number | null
  k: number | null
  ca: number | null
  mg: number | null
  vldsia: number | null
  elcd: number | null
}

export type ParcelResponse = {
  status: 'ok' | 'partial' | 'error'
  message?: string
  center?: [number, number]
  radius_m?: number
  parcel_count?: number
  exam_parcel_count?: number
  type?: 'FeatureCollection'
  features: GeoJSON.Feature<GeoJSON.MultiPolygon, ParcelProps>[]
}

export async function fetchParcels(lon: number, lat: number, signal?: AbortSignal): Promise<ParcelResponse> {
  try {
    const resp = await fetch(`/api/env-map/parcels?lon=${lon.toFixed(4)}&lat=${lat.toFixed(4)}`, { signal })
    if (!resp.ok) return { status: 'error', features: [] }
    return (await resp.json()) as ParcelResponse
  } catch {
    return { status: 'error', features: [] }
  }
}

export async function fetchEnvWeather(): Promise<EnvWeatherResponse> {
  try {
    const resp = await fetch('/api/env-map/weather')
    if (!resp.ok) return { status: 'error' }
    return (await resp.json()) as EnvWeatherResponse
  } catch {
    return { status: 'error' }
  }
}

/** 토양 화학성 통계 — 첫 화면(기상)에는 안 쓰여 지도·기상 자료보다 늦게 받아도 된다(init에 priority: 'low'를 넘긴다) */
export async function fetchSoilChemStats(init?: RequestInit): Promise<SoilChemStats | null> {
  try {
    const resp = await fetch('/api/env-map/soil', init)
    if (!resp.ok) return null
    return (await resp.json()) as SoilChemStats
  } catch {
    return null
  }
}
