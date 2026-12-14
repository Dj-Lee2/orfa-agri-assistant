import {
  normalizeScienceOnField,
  normalizeScienceOnMaterialType,
  normalizeScienceOnPage,
  normalizeScienceOnQuery,
  normalizeScienceOnSort,
} from '../api/scienceon'
import type {
  ScienceOnMaterialType,
  ScienceOnSearchField,
  ScienceOnSort,
} from '../types/scienceon'

export type ScienceOnSearchState = {
  q: string
  material_type: ScienceOnMaterialType
  field: ScienceOnSearchField
  year_from?: number
  year_to?: number
  sort: ScienceOnSort
  page: number
}

function urlYear(value: string | null) {
  if (!value) return undefined
  if (!/^\d{4}$/.test(value)) return undefined
  const parsed = Number(value)
  return parsed >= 1900 && parsed <= 2100 ? parsed : undefined
}

export function parseScienceOnSearchState(search: string): ScienceOnSearchState | null {
  const params = new URLSearchParams(search)
  let q = ''
  try {
    q = normalizeScienceOnQuery(params.get('q'))
  } catch {
    return null
  }
  if (!q) return null

  const materialType = normalizeScienceOnMaterialType(params.get('type'))
  const yearFrom = urlYear(params.get('year_from'))
  const yearTo = urlYear(params.get('year_to'))
  if (yearFrom !== undefined && yearTo !== undefined && yearFrom > yearTo) return null

  return {
    q,
    material_type: materialType,
    field: normalizeScienceOnField(params.get('field'), materialType),
    year_from: yearFrom,
    year_to: yearTo,
    sort: normalizeScienceOnSort(params.get('sort'), materialType),
    page: normalizeScienceOnPage(params.get('page')),
  }
}

export function scienceOnSearchPath(pathname: string, state: ScienceOnSearchState) {
  const params = new URLSearchParams()
  params.set('q', normalizeScienceOnQuery(state.q))
  if (state.material_type !== 'article') params.set('type', state.material_type)
  if (state.field !== 'all') params.set('field', state.field)
  if (state.year_from !== undefined) params.set('year_from', String(state.year_from))
  if (state.year_to !== undefined) params.set('year_to', String(state.year_to))
  if (state.sort !== 'relevance') params.set('sort', state.sort)
  if (state.page > 1) params.set('page', String(normalizeScienceOnPage(state.page)))
  return `${pathname}?${params.toString()}`
}
