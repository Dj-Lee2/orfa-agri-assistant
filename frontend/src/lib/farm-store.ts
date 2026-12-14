// 내 농장 — 기상·토양 화면이 함께 쓰는 농장 목록(이 기기 브라우저에만 저장).
// 농장 = 이름 + 지역(기상 격자 지역 이름 · 토양검정 법정동) + 담은 필지 지번.
// 예전 기상 화면 '내 농장으로 저장'(orfa.farmProfile)에 지역이 있으면 처음 한 번 첫 농장으로 옮긴다.
import { getFarmProfile } from './farm-profile'

export type FarmWeatherRegion = { sido: string; sigungu: string; dong: string; ri: string; forecastArea: string }
export type FarmSoilRegion = { code: string; label: string }

export type Farm = {
  id: string
  name: string
  /** 법정동 전체 이름(시도부터 리까지) */
  label: string
  weather: FarmWeatherRegion | null
  soil: FarmSoilRegion | null
  lots: string[]
  /** 다른 쪽 지역 이름 찾기를 한 번 마쳤는지 */
  resolved: boolean
}

export type FarmStore = { version: 1; farms: Farm[]; activeId: string | null }

export const FARMS_STORAGE_KEY = 'orfa.farms'
const MAX_FARMS = 20
const MAX_LOTS = 30

export function weatherLabel(region?: Partial<FarmWeatherRegion> | null) {
  return [region?.sido, region?.sigungu, region?.dong, region?.ri]
    .filter((part, index, parts) => Boolean(part) && (index === 0 || part !== parts[index - 1]))
    .join(' ')
}

const text = (value: unknown, max = 80) => (typeof value === 'string' ? value.trim().slice(0, max) : '')

function cleanWeather(value: unknown): FarmWeatherRegion | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const region = { sido: text(v.sido), sigungu: text(v.sigungu), dong: text(v.dong), ri: text(v.ri), forecastArea: text(v.forecastArea) }
  return region.sido && region.sigungu && region.dong ? region : null
}

function cleanSoil(value: unknown): FarmSoilRegion | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const code = text(v.code, 10)
  return /^\d{10}$/.test(code) ? { code, label: text(v.label) } : null
}

function cleanFarm(value: unknown): Farm | null {
  if (!value || typeof value !== 'object') return null
  const v = value as Record<string, unknown>
  const weather = cleanWeather(v.weather)
  const soil = cleanSoil(v.soil)
  const label = text(v.label) || soil?.label || weatherLabel(weather)
  if (!label || (!weather && !soil)) return null
  const lots = Array.isArray(v.lots) ? [...new Set(v.lots.map((lot) => text(lot, 20)).filter(Boolean))].slice(0, MAX_LOTS) : []
  return {
    id: text(v.id, 40) || newFarmId(),
    name: text(v.name, 20) || shortName(label),
    label,
    weather,
    soil,
    lots,
    resolved: v.resolved === true || Boolean(weather && soil),
  }
}

export function shortName(label: string) {
  return label.split(' ').at(-1) ?? label
}

let seq = 0
export function newFarmId() {
  seq += 1
  return `f${Date.now().toString(36)}${seq.toString(36)}`
}

/** 저장값 읽기 — 깨진 값은 버리고, 처음이면 예전 '내 농장으로 저장' 지역을 옮긴다 */
export function readFarmStore(): FarmStore {
  const empty: FarmStore = { version: 1, farms: [], activeId: null }
  if (typeof window === 'undefined') return empty
  try {
    const raw = window.localStorage.getItem(FARMS_STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as { version?: number; farms?: unknown[]; activeId?: unknown }
      if (parsed?.version !== 1 || !Array.isArray(parsed.farms)) return empty
      const farms = parsed.farms.map(cleanFarm).filter((farm): farm is Farm => Boolean(farm)).slice(0, MAX_FARMS)
      const activeId = typeof parsed.activeId === 'string' && farms.some((farm) => farm.id === parsed.activeId) ? parsed.activeId : farms[0]?.id ?? null
      return { version: 1, farms, activeId }
    }
  } catch {
    return empty
  }
  return migrateFromFarmProfile()
}

export function migrateFromFarmProfile(): FarmStore {
  const region = cleanWeather(getFarmProfile()?.region)
  if (!region) return { version: 1, farms: [], activeId: null }
  const label = weatherLabel(region)
  const farm: Farm = { id: newFarmId(), name: shortName(label), label, weather: region, soil: null, lots: [], resolved: false }
  return { version: 1, farms: [farm], activeId: farm.id }
}

export function writeFarmStore(store: FarmStore) {
  try {
    window.localStorage.setItem(FARMS_STORAGE_KEY, JSON.stringify(store))
  } catch { /* 저장 공간을 못 쓰면 이번 방문 동안만 */ }
}

// ── 바꾸기(순수 함수) — 화면 훅이 그대로 부른다

export function addFarm(store: FarmStore, from: { weather?: FarmWeatherRegion | null; soil?: FarmSoilRegion | null; lot?: string }): FarmStore {
  const label = from.soil?.label || weatherLabel(from.weather)
  if (!label) return store
  const same = store.farms.find((farm) => farm.label === label)
  if (same) {
    const lots = from.lot && !same.lots.includes(from.lot) ? [...same.lots, from.lot].slice(0, MAX_LOTS) : same.lots
    return {
      ...store,
      activeId: same.id,
      farms: store.farms.map((farm) => (farm.id === same.id ? { ...farm, lots, weather: farm.weather ?? from.weather ?? null, soil: farm.soil ?? from.soil ?? null } : farm)),
    }
  }
  const farm: Farm = {
    id: newFarmId(),
    name: shortName(label),
    label,
    weather: from.weather ?? null,
    soil: from.soil ?? null,
    lots: from.lot ? [from.lot] : [],
    resolved: Boolean(from.weather && from.soil),
  }
  return { ...store, activeId: farm.id, farms: [farm, ...store.farms].slice(0, MAX_FARMS) }
}

export function removeFarm(store: FarmStore, id: string): FarmStore {
  const farms = store.farms.filter((farm) => farm.id !== id)
  return { ...store, farms, activeId: store.activeId === id ? farms[0]?.id ?? null : store.activeId }
}

export function updateFarm(store: FarmStore, id: string, patch: (farm: Farm) => Farm): FarmStore {
  return { ...store, farms: store.farms.map((farm) => (farm.id === id ? patch(farm) : farm)) }
}

export function toggleLot(farm: Farm, lot: string): Farm {
  return { ...farm, lots: farm.lots.includes(lot) ? farm.lots.filter((l) => l !== lot) : [...farm.lots, lot].slice(0, MAX_LOTS) }
}

export function renameFarm(farm: Farm, name: string): Farm {
  const next = name.trim().slice(0, 20)
  return next ? { ...farm, name: next } : farm
}
