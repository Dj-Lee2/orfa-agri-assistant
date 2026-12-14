export interface FarmProfileRegion {
  sido?: string
  sigungu?: string
  dong?: string
  ri?: string
  forecastArea?: string
}

export interface FarmProfile {
  version: 1
  region: FarmProfileRegion
  crops: string[]
  updatedAt: string
}

const FARM_PROFILE_STORAGE_KEY = 'orfa.farmProfile'

function canUseLocalStorage() {
  return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function cleanText(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function normalizeRegion(value: unknown): FarmProfileRegion {
  if (!isRecord(value)) return {}
  return {
    sido: cleanText(value.sido) || undefined,
    sigungu: cleanText(value.sigungu) || undefined,
    dong: cleanText(value.dong) || undefined,
    ri: cleanText(value.ri) || undefined,
    forecastArea: cleanText(value.forecastArea) || undefined,
  }
}

function isCompleteRegion(region: FarmProfileRegion) {
  return Boolean(region.sido && region.sigungu && region.dong)
}

function normalizeCrops(value: unknown) {
  if (!Array.isArray(value)) return []
  return value
    .map((item) => cleanText(item))
    .filter(Boolean)
    .slice(0, 3)
}

function todayLocalDate() {
  const now = new Date()
  const month = String(now.getMonth() + 1).padStart(2, '0')
  const day = String(now.getDate()).padStart(2, '0')
  return `${now.getFullYear()}-${month}-${day}`
}

export function getFarmProfile(): FarmProfile | null {
  if (!canUseLocalStorage()) return null

  try {
    const raw = window.localStorage.getItem(FARM_PROFILE_STORAGE_KEY)
    if (!raw) return null

    const parsed: unknown = JSON.parse(raw)
    if (!isRecord(parsed) || parsed.version !== 1) return null

    const crops = normalizeCrops(parsed.crops)
    const region = normalizeRegion(parsed.region)

    if (!crops.length && !isCompleteRegion(region)) return null

    return {
      version: 1,
      region,
      crops,
      updatedAt: cleanText(parsed.updatedAt) || todayLocalDate(),
    }
  } catch {
    return null
  }
}

