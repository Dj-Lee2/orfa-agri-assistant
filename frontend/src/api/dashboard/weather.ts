import type { WeatherAll, WeatherRegionSearchItem, WeatherWarnings } from '@/types/dashboard'
import { apiFetch, type ItemsResponse } from './core'
import type { NormalsWindow, PeriodResult, PeriodSource, PeriodStations } from '@/lib/weather-period'

// 특보 API 실패는 배너 숨김으로 처리 — 화면을 막지 않는다
const WEATHER_WARNINGS_FALLBACK: WeatherWarnings = {
  status: 'unavailable',
  source: '',
  announced_at: '',
  warnings: [],
  region: { sido: '', sigungu: '', has_match: false, has_unknown: false, has_broad: false },
}

const WEATHER_ERROR_RESPONSE: WeatherAll = {
  status: 'error',
  label: '',
  nx: 0,
  ny: 0,
  now: { status: 'error', base_date: '', base_time: '', data: {} },
  hourly: { status: 'error', base_date: '', base_time: '', items: [] },
  daily: { status: 'error', base_date: '', base_time: '', days: [] },
}

export async function fetchWeather(opts: {
  sido: string
  sigungu?: string
  dong?: string
  ri?: string
  forecastArea?: string
}): Promise<WeatherAll> {
  const sp = new URLSearchParams({ sido: opts.sido })
  if (opts.sigungu) sp.set('sigungu', opts.sigungu)
  if (opts.dong) sp.set('dong', opts.dong)
  if (opts.ri) sp.set('ri', opts.ri)
  if (opts.forecastArea) sp.set('forecast_area', opts.forecastArea)
  return apiFetch<WeatherAll>(`/api/weather?${sp}`, WEATHER_ERROR_RESPONSE)
}

export async function fetchWeatherWarnings(opts: { sido: string; sigungu?: string }): Promise<WeatherWarnings> {
  const sp = new URLSearchParams({ sido: opts.sido })
  if (opts.sigungu) sp.set('sigungu', opts.sigungu)
  return apiFetch<WeatherWarnings>(`/api/weather/warnings?${sp}`, WEATHER_WARNINGS_FALLBACK)
}

export async function fetchWeatherSearch(query: string, limit = 12): Promise<WeatherRegionSearchItem[]> {
  const data = await apiFetch<ItemsResponse<WeatherRegionSearchItem>>(`/api/weather/search?q=${encodeURIComponent(query)}&limit=${limit}`, { items: [] })
  return data.items || []
}

// 기간 그래프(연구용) — 지점 후보와 일자료. 실패하면 화면이 오류 안내를 그린다.
export async function fetchPeriodStations(opts: { sido: string; sigungu: string }): Promise<PeriodStations> {
  const sp = new URLSearchParams({ sido: opts.sido, sigungu: opts.sigungu })
  return apiFetch<PeriodStations>(`/api/weather/period/stations?${sp}`, { agri: [], asos: [], asos_all: [] })
}

export async function fetchPeriod(opts: { source: PeriodSource; station: string; start: string; end: string; sido: string; sigungu: string; normals?: NormalsWindow }): Promise<PeriodResult | { status: 'error'; message: string }> {
  const sp = new URLSearchParams({ ...opts, normals: opts.normals ?? 'wmo' })
  return apiFetch<PeriodResult | { status: 'error'; message: string }>(`/api/weather/period?${sp}`, { status: 'error', message: '관측 자료를 불러오지 못했습니다. 잠시 뒤 다시 조회해 주세요.' })
}
