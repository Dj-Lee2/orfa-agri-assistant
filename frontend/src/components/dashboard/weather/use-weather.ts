// 기상 조회 — 기존 /api/weather·/api/weather/warnings 응답을 그대로 읽는다.
// 같은 지역을 본문과 '내 농장' 사이드바가 함께 부르므로 10분 동안 한 번만 받는다(실패는 버림).
import { useEffect, useMemo, useState } from 'react'
import { fetchWeather, fetchWeatherWarnings } from '@/api/dashboard'
import type { WeatherAll, WeatherWarnings } from '@/types/dashboard'
import { summarizeActiveWarnings, summarizeNext24Hours, type AdvisoryCard, type WeatherAdvisorySummary } from '@/lib/weather-advisory-rules'
import { weatherLabel, type FarmWeatherRegion } from '@/lib/farm-store'
import { buildTimeline, makeWorkCards, nextHours, type HourSlot } from '@/lib/weather-timeline'
import { warningApplicabilityGroups } from '@/lib/weather-warning-contract'

type Pair = [WeatherAll, WeatherWarnings | null]
const cache = new Map<string, { at: number; promise: Promise<Pair> }>()
const CACHE_MS = 10 * 60 * 1000

function fetchCached(region: FarmWeatherRegion, force: boolean): Promise<Pair> {
  const key = `${weatherLabel(region)}|${region.forecastArea}`
  const hit = cache.get(key)
  if (!force && hit && Date.now() - hit.at < CACHE_MS) return hit.promise
  const promise = Promise.all([
    fetchWeather(region),
    fetchWeatherWarnings({ sido: region.sido, sigungu: region.sigungu }).catch(() => null),
  ]).then((pair): Pair => {
    if (pair[0].status === 'error') cache.delete(key)
    return pair
  })
  promise.catch(() => cache.delete(key))
  cache.set(key, { at: Date.now(), promise })
  return promise
}

export type WeatherView = {
  data: WeatherAll
  warnings: WeatherWarnings | null
  cards: AdvisoryCard[]
  next24: WeatherAdvisorySummary
  timeline: HourSlot[]
  next: HourSlot[]
  /** 조회 지역에 발효 중인 특보 이름 */
  activeWarnings: string[]
}

export type WeatherResult =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; retry: () => void }
  | { status: 'empty'; retry: () => void }
  | { status: 'choose'; data: WeatherAll }
  | { status: 'ok'; view: WeatherView }

function hasForecast(data: WeatherAll) {
  return Boolean(Object.keys(data.now?.data ?? {}).length || data.hourly?.items?.length || data.daily?.days?.length)
}

export function useWeather(region: FarmWeatherRegion | null): WeatherResult {
  const [reload, setReload] = useState(0)
  const key = region ? `${weatherLabel(region)}|${region.forecastArea}` : ''
  const [state, setState] = useState<{ key: string; reload: number; pair: Pair | null } | null>(null)
  useEffect(() => {
    if (!region) return
    let cancelled = false
    fetchCached(region, reload > 0)
      .then((pair) => { if (!cancelled) setState({ key, reload, pair }) })
      .catch(() => { if (!cancelled) setState({ key, reload, pair: null }) })
    return () => { cancelled = true }
  }, [key, reload]) // eslint-disable-line react-hooks/exhaustive-deps -- key가 지역을 담는다

  const pair = state && state.key === key && state.reload === reload ? state.pair : undefined
  const view = useMemo<WeatherView | null>(() => {
    if (!pair) return null
    const [data, warnings] = pair
    if (data.status === 'error' || data.status === 'needs_location_choice' || !hasForecast(data)) return null
    const active = summarizeActiveWarnings(warnings)
    const timeline = buildTimeline(data)
    const next = nextHours(timeline, data, 24)
    return {
      data,
      warnings,
      cards: makeWorkCards(data, active, next),
      next24: summarizeNext24Hours(data),
      timeline,
      next,
      activeWarnings: warnings ? warningApplicabilityGroups(warnings).matched.map((w) => w.title) : [],
    }
  }, [pair])

  const retry = () => setReload((n) => n + 1)
  if (!region) return { status: 'idle' }
  if (pair === undefined) return { status: 'loading' }
  if (pair === null || pair[0].status === 'error') return { status: 'error', retry }
  if (pair[0].status === 'needs_location_choice' && pair[0].forecast_areas?.length) return { status: 'choose', data: pair[0] }
  if (!view) return { status: 'empty', retry }
  return { status: 'ok', view }
}
