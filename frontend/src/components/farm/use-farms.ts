// 내 농장 훅 — 저장소 읽기·쓰기, 다른 쪽 지역 이름 채우기, 오른쪽 사이드바 열림.
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchAddressSearch, fetchWeatherSearch } from '@/api/dashboard'
import {
  addFarm,
  readFarmStore,
  removeFarm,
  renameFarm,
  toggleLot,
  updateFarm,
  weatherLabel,
  writeFarmStore,
  type Farm,
  type FarmSoilRegion,
  type FarmStore,
  type FarmWeatherRegion,
} from '@/lib/farm-store'

/** 리 이름으로 기상 격자 지역을 찾는다 — 이름이 똑같은 것만 */
async function resolveWeather(label: string): Promise<FarmWeatherRegion | null> {
  const q = label.split(' ').slice(-2).join(' ')
  const items = await fetchWeatherSearch(q).catch(() => [])
  for (const item of items) {
    if (item.level !== 'dong' || !item.dong) continue
    const region: FarmWeatherRegion = { sido: item.sido, sigungu: item.sigungu, dong: item.dong, ri: item.ri ?? '', forecastArea: '' }
    if (weatherLabel(region) === label) return region
  }
  return null
}

/** 기상 지역으로 토양검정 법정동(리·리 없는 동)을 찾는다 — 이름이 똑같은 것만 */
async function resolveSoil(region: FarmWeatherRegion): Promise<FarmSoilRegion | null> {
  const q = [region.dong, region.ri].filter(Boolean).join(' ')
  const res = await fetchAddressSearch(q, { leafOnly: true }).catch(() => ({ items: [] }))
  const label = weatherLabel(region)
  const hit = (res.items ?? []).find((item) => item.address === label)
  return hit ? { code: hit.code, label } : null
}

export function useFarms() {
  const [store, setStore] = useState<FarmStore>(readFarmStore)
  const first = useRef(true)
  useEffect(() => {
    if (first.current) { first.current = false; if (!store.farms.length) return }
    writeFarmStore(store)
  }, [store])

  // 다른 탭에서 바꾸면 따라간다
  useEffect(() => {
    const onStorage = (event: StorageEvent) => { if (event.key === 'orfa.farms') setStore(readFarmStore()) }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  // 한쪽 이름만 있는 농장은 다른 쪽을 한 번 찾아 채운다(못 찾아도 다시 묻지 않음)
  useEffect(() => {
    const todo = store.farms.filter((farm) => !farm.resolved)
    if (!todo.length) return
    let cancelled = false
    void Promise.all(todo.map(async (farm) => ({
      id: farm.id,
      weather: farm.weather ?? await resolveWeather(farm.label),
      soil: farm.soil ?? (farm.weather ? await resolveSoil(farm.weather) : null),
    }))).then((done) => {
      if (cancelled) return
      setStore((s) => done.reduce((acc, d) => updateFarm(acc, d.id, (farm) => ({ ...farm, weather: d.weather, soil: d.soil, resolved: true })), s))
    })
    return () => { cancelled = true }
  }, [store.farms])

  const active = store.farms.find((farm) => farm.id === store.activeId) ?? store.farms[0] ?? null
  return {
    farms: store.farms,
    active,
    setActive: useCallback((id: string) => setStore((s) => ({ ...s, activeId: id })), []),
    add: useCallback((from: { weather?: FarmWeatherRegion | null; soil?: FarmSoilRegion | null; lot?: string }) => setStore((s) => addFarm(s, from)), []),
    remove: useCallback((id: string) => setStore((s) => removeFarm(s, id)), []),
    rename: useCallback((id: string, name: string) => setStore((s) => updateFarm(s, id, (farm) => renameFarm(farm, name))), []),
    toggleLot: useCallback((id: string, lot: string) => setStore((s) => updateFarm(s, id, (farm) => toggleLot(farm, lot))), []),
    /** 예보구역을 고른 결과 등 — 농장의 기상 지역만 바꾼다 */
    setWeather: useCallback((id: string, weather: FarmWeatherRegion) => setStore((s) => updateFarm(s, id, (farm) => ({ ...farm, weather }))), []),
    findByWeather: (region: FarmWeatherRegion | null) => (region ? store.farms.find((farm) => farm.weather && weatherLabel(farm.weather) === weatherLabel(region)) ?? null : null),
    findBySoil: (code?: string | null) => (code ? store.farms.find((farm) => farm.soil?.code === code) ?? null : null),
  }
}

export type FarmsApi = ReturnType<typeof useFarms>
export type { Farm }

// ── 오른쪽 사이드바: 넓은 화면(1280px~)은 본문 옆에 붙이고 열림을 기억, 좁은 화면은 서랍(기본 닫힘)

const RAIL_KEY = 'orfa.farmRail.open'
export const RAIL_DOCK_QUERY = '(min-width: 1280px)'

function useMedia(query: string) {
  const [match, setMatch] = useState(() => typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches)
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const mq = window.matchMedia(query)
    const sync = () => setMatch(mq.matches)
    sync()
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [query])
  return match
}

export function useFarmRail() {
  const docked = useMedia(RAIL_DOCK_QUERY)
  const [dockOpen, setDockOpen] = useState(() => {
    try { return window.localStorage.getItem(RAIL_KEY) !== '0' } catch { return true }
  })
  const [sheetOpen, setSheetOpen] = useState(false)
  useEffect(() => {
    try { window.localStorage.setItem(RAIL_KEY, dockOpen ? '1' : '0') } catch { /* 무시 */ }
  }, [dockOpen])
  const open = docked ? dockOpen : sheetOpen
  const setOpen = useCallback((value: boolean) => (docked ? setDockOpen(value) : setSheetOpen(value)), [docked])
  return { docked, open, setOpen, closeIfSheet: () => { if (!docked) setSheetOpen(false) } }
}

export type FarmRailApi = ReturnType<typeof useFarmRail>

/** 요소의 실제 폭 — 양쪽 사이드바가 열리고 닫혀도 화면 폭이 아니라 본문 폭으로 배치를 고른다 */
export function useElementWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [width, setWidth] = useState(0)
  const observer = useRef<ResizeObserver | null>(null)
  const ref = useCallback((el: T | null) => {
    observer.current?.disconnect()
    if (!el) return
    setWidth(el.clientWidth)
    if (typeof ResizeObserver === 'undefined') return
    observer.current = new ResizeObserver(([entry]) => setWidth(Math.round(entry.contentRect.width)))
    observer.current.observe(el)
  }, [])
  return [ref, width]
}
