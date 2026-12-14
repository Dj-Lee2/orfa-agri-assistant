import type {
  ScienceOnDetail,
  ScienceOnDocumentType,
  ScienceOnFacetItem,
  ScienceOnFacets,
  ScienceOnLinkedDocument,
  ScienceOnLinkedDocumentCollection,
  ScienceOnMaterialType,
  ScienceOnSearchField,
  ScienceOnSearchItem,
  ScienceOnSearchParams,
  ScienceOnSearchResponse,
  ScienceOnSort,
} from '@/types/scienceon'

const SEARCH_ENDPOINT = '/api/scienceon/search'
const DETAIL_ENDPOINT_PATTERN = /^\/api\/scienceon\/detail\/[a-f0-9]{32}$/i
const DEFAULT_LIMIT = 10
const MAX_LIMIT = 20
const MAX_LINKED_DOCUMENTS = 20
const MAX_FACET_ITEMS = 10
export const SCIENCEON_MAX_PAGE = 100
export const SCIENCEON_QUERY_MAX_LENGTH = 100
const SOURCE_HOSTS = [
  'scienceon.kisti.re.kr',
  'scienceon.kr',
  'kisti.re.kr',
  'kosen.kr',
]
const DOCUMENT_TYPES = new Set<ScienceOnDocumentType>([
  'domestic_article',
  'international_article',
  'conference_paper',
  'thesis',
  'national_rd_report',
  'analysis_report',
  'other',
])
const SENSITIVE_PROVIDER_REFERENCE = /[A-Z]{4,8}\d{6,}[A-Z0-9._:-]*/i
const EMPTY_FACETS: ScienceOnFacets = {
  scope: 'page',
  document_types: [],
  published_years: [],
  sources: [],
}

export const SCIENCEON_SEARCH_ERROR_MESSAGE = '연구자료를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.'
export const SCIENCEON_AUTH_REFRESH_MESSAGE = '자료 연결을 갱신 중입니다. 잠시 후 다시 시도해 주세요.'
export const SCIENCEON_RATE_LIMIT_MESSAGE = '자료 검색 요청이 많습니다. 잠시 후 다시 시도해 주세요.'
export const SCIENCEON_DETAIL_EXPIRED_MESSAGE = '상세정보가 만료되었습니다. 다시 검색해 주세요.'
export const SCIENCEON_INPUT_ERROR_MESSAGE = '검색 조건을 확인해 주세요.'
export const SCIENCEON_SOURCE_LABEL = 'ScienceON (KISTI)'

export class ScienceOnRequestError extends Error {
  readonly status: number
  readonly retryAfterSeconds: number | null

  constructor(message: string, status: number, retryAfterSeconds: number | null = null) {
    super(message)
    this.name = 'ScienceOnRequestError'
    this.status = status
    this.retryAfterSeconds = retryAfterSeconds
  }
}

function clampInteger(value: unknown, fallback: number, min: number, max: number) {
  const numberValue = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(numberValue)) return fallback
  return Math.min(max, Math.max(min, Math.floor(numberValue)))
}

export function normalizeScienceOnMaterialType(value: unknown): ScienceOnMaterialType {
  return value === 'report' ? 'report' : 'article'
}

export function normalizeScienceOnField(
  field: unknown,
  materialType: ScienceOnMaterialType = 'article',
): ScienceOnSearchField {
  const common = field === 'title'
    || field === 'author'
    || field === 'abstract'
    || field === 'keyword'
    || field === 'publisher'
  if (common) return field
  if (materialType === 'article' && (field === 'doi' || field === 'issn')) return field
  return 'all'
}

export function normalizeScienceOnSort(
  sort: unknown,
  materialType: ScienceOnMaterialType = 'article',
): ScienceOnSort {
  if (sort === 'latest' || sort === 'title') return sort
  if (materialType === 'article' && sort === 'journal') return sort
  if (materialType === 'report' && sort === 'author') return sort
  return 'relevance'
}

export function normalizeScienceOnPage(page: unknown) {
  return clampInteger(page, 1, 1, SCIENCEON_MAX_PAGE)
}

export function normalizeScienceOnLimit(limit: unknown) {
  return clampInteger(limit, DEFAULT_LIMIT, 1, MAX_LIMIT)
}

export function normalizeScienceOnYear(value: unknown) {
  if (value === null || value === undefined || value === '') return null
  const normalized = clampInteger(value, 0, 1900, 2100)
  return normalized > 0 ? normalized : null
}

export function normalizeScienceOnQuery(value: unknown) {
  const query = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (query.length > SCIENCEON_QUERY_MAX_LENGTH) {
    throw new RangeError(`검색어는 ${SCIENCEON_QUERY_MAX_LENGTH}자 이하로 입력해 주세요.`)
  }
  return query
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : null
}

function asString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function asIdentifier(value: unknown) {
  const text = asString(value).replace(/^[\s;,|]+|[\s;,|]+$/g, '')
  return /[0-9]/.test(text) ? text : ''
}

function normalizeDocumentType(value: unknown): ScienceOnDocumentType {
  return typeof value === 'string' && DOCUMENT_TYPES.has(value as ScienceOnDocumentType)
    ? value as ScienceOnDocumentType
    : 'other'
}

function normalizeFacetItems(
  value: unknown,
  isAllowed: (candidate: string) => boolean,
): ScienceOnFacetItem[] {
  if (!Array.isArray(value)) return []
  const seen = new Set<string>()
  const result: ScienceOnFacetItem[] = []
  for (const raw of value.slice(0, MAX_FACET_ITEMS * 2)) {
    const item = asRecord(raw)
    const candidate = asString(item?.value).slice(0, 300)
    const count = clampInteger(item?.count, 0, 0, MAX_LIMIT)
    if (!candidate || count < 1 || !isAllowed(candidate) || seen.has(candidate)) continue
    seen.add(candidate)
    result.push({ value: candidate, count })
    if (result.length >= MAX_FACET_ITEMS) break
  }
  return result
}

function normalizeFacets(value: unknown): ScienceOnFacets {
  const facets = asRecord(value)
  if (!facets || facets.scope !== 'page') return EMPTY_FACETS
  return {
    scope: 'page',
    document_types: normalizeFacetItems(
      facets.document_types,
      (candidate) => DOCUMENT_TYPES.has(candidate as ScienceOnDocumentType),
    ),
    published_years: normalizeFacetItems(facets.published_years, (candidate) => /^\d{4}$/.test(candidate)),
    sources: normalizeFacetItems(facets.sources, () => true),
  }
}

export function safeScienceOnSourceUrl(value: unknown) {
  const candidate = asString(value)
  if (!candidate) return ''
  try {
    const url = new URL(candidate)
    const host = url.hostname.toLowerCase()
    const allowedHost = SOURCE_HOSTS.some((sourceHost) => host === sourceHost || host.endsWith(`.${sourceHost}`))
    if (
      url.protocol !== 'https:'
      || (url.port && url.port !== '443')
      || !allowedHost
      || Boolean(url.username)
      || Boolean(url.password)
      || Boolean(url.hash)
      || Boolean(url.search)
      || SENSITIVE_PROVIDER_REFERENCE.test(decodeURIComponent(url.pathname))
    ) return ''
    return url.toString()
  } catch {
    return ''
  }
}

export function safeScienceOnOpenUrl(value: unknown) {
  const candidate = asString(value)
  if (!candidate || !/^\/api\/scienceon\/open\/[a-f0-9]{32}$/i.test(candidate)) return ''
  return candidate
}

export function safeScienceOnDetailUrl(value: unknown) {
  const candidate = asString(value)
  return DETAIL_ENDPOINT_PATTERN.test(candidate) ? candidate : ''
}

function normalizeItem(value: unknown, materialType: ScienceOnMaterialType): ScienceOnSearchItem | null {
  const item = asRecord(value)
  if (!item) return null
  const title = asString(item.title)
  if (!title) return null
  return {
    material_type: materialType,
    document_type: normalizeDocumentType(item.document_type),
    title,
    authors: asString(item.authors),
    journal: asString(item.journal),
    publisher: asString(item.publisher),
    published_year: asString(item.published_year),
    published_date: asString(item.published_date),
    pages: asString(item.pages),
    doi: asString(item.doi),
    keywords: asString(item.keywords),
    abstract: asString(item.abstract),
    source_url: safeScienceOnSourceUrl(item.source_url),
    source_open_url: safeScienceOnOpenUrl(item.source_open_url),
    fulltext_url: safeScienceOnSourceUrl(item.fulltext_url),
    fulltext_open_url: safeScienceOnOpenUrl(item.fulltext_open_url),
    detail_url: safeScienceOnDetailUrl(item.detail_url),
  }
}

function errorResponse(
  params: ScienceOnSearchParams,
  message = SCIENCEON_SEARCH_ERROR_MESSAGE,
  retryAfterSeconds: number | null = null,
): ScienceOnSearchResponse {
  return {
    status: 'error',
    material_type: normalizeScienceOnMaterialType(params.material_type),
    query: typeof params.q === 'string' ? params.q.trim() : '',
    page: normalizeScienceOnPage(params.page),
    limit: normalizeScienceOnLimit(params.limit),
    total_count: 0,
    items: [],
    facets: EMPTY_FACETS,
    message,
    ...(retryAfterSeconds ? { retry_after_seconds: retryAfterSeconds } : {}),
  }
}

export function normalizeScienceOnSearchResponse(
  payload: unknown,
  params: ScienceOnSearchParams,
): ScienceOnSearchResponse {
  const data = asRecord(payload)
  if (!data || data.status !== 'ok') return errorResponse(params)
  const materialType = normalizeScienceOnMaterialType(data.material_type ?? params.material_type)
  const page = normalizeScienceOnPage(data.page)
  const limit = normalizeScienceOnLimit(data.limit)
  const items = Array.isArray(data.items)
    ? data.items.flatMap((item) => {
        const normalized = normalizeItem(item, materialType)
        return normalized ? [normalized] : []
      })
    : []

  return {
    status: 'ok',
    material_type: materialType,
    query: asString(data.query) || (typeof params.q === 'string' ? params.q.trim() : ''),
    page,
    limit,
    total_count: Math.max(0, clampInteger(data.total_count, items.length, 0, Number.MAX_SAFE_INTEGER)),
    items,
    facets: normalizeFacets(data.facets),
  }
}

function normalizeLinkedDocument(value: unknown): ScienceOnLinkedDocument | null {
  const item = asRecord(value)
  if (!item) return null
  const title = asString(item.title)
  if (!title) return null
  return {
    title,
    authors: asString(item.authors),
    journal: asString(item.journal),
    published_year: asString(item.published_year),
    volume: asString(item.volume),
    issue: asString(item.issue),
    pages: asString(item.pages),
    doi: asString(item.doi),
    source_url: safeScienceOnSourceUrl(item.source_url),
    source_open_url: safeScienceOnOpenUrl(item.source_open_url),
    fulltext_url: safeScienceOnSourceUrl(item.fulltext_url),
    fulltext_open_url: safeScienceOnOpenUrl(item.fulltext_open_url),
  }
}

function normalizeLinkedDocuments(value: unknown): ScienceOnLinkedDocumentCollection {
  const collection = asRecord(value)
  const items = Array.isArray(collection?.items)
    ? collection.items.slice(0, MAX_LINKED_DOCUMENTS).flatMap((item) => {
        const normalized = normalizeLinkedDocument(item)
        return normalized ? [normalized] : []
      })
    : []
  const totalCount = Math.max(
    items.length,
    clampInteger(collection?.total_count, items.length, 0, Number.MAX_SAFE_INTEGER),
  )
  return {
    total_count: totalCount,
    truncated: collection?.truncated === true || totalCount > items.length,
    items,
  }
}

export function normalizeScienceOnDetailResponse(payload: unknown): ScienceOnDetail | null {
  const data = asRecord(payload)
  if (!data || data.status !== 'ok') return null
  const title = asString(data.title)
  if (!title) return null
  return {
    status: 'ok',
    material_type: normalizeScienceOnMaterialType(data.material_type),
    document_type: normalizeDocumentType(data.document_type),
    title,
    authors: asString(data.authors),
    affiliation: asString(data.affiliation),
    journal: asString(data.journal),
    publisher: asString(data.publisher),
    issn: asIdentifier(data.issn),
    isbn: asIdentifier(data.isbn),
    volume: asString(data.volume),
    issue: asString(data.issue),
    pages: asString(data.pages),
    published_year: asString(data.published_year),
    published_date: asString(data.published_date),
    doi: asString(data.doi),
    keywords: asString(data.keywords),
    abstract: asString(data.abstract),
    source_url: safeScienceOnSourceUrl(data.source_url),
    source_open_url: safeScienceOnOpenUrl(data.source_open_url),
    fulltext_url: safeScienceOnSourceUrl(data.fulltext_url),
    fulltext_open_url: safeScienceOnOpenUrl(data.fulltext_open_url),
    related_documents: normalizeLinkedDocuments(data.related_documents),
    citing_documents: normalizeLinkedDocuments(data.citing_documents),
    reference_documents: normalizeLinkedDocuments(data.reference_documents),
  }
}

export function scienceOnErrorMessageForStatus(status: number) {
  if (status === 400 || status === 422) return SCIENCEON_INPUT_ERROR_MESSAGE
  if (status === 404) return SCIENCEON_DETAIL_EXPIRED_MESSAGE
  if (status === 429) return SCIENCEON_RATE_LIMIT_MESSAGE
  if (status === 503) return SCIENCEON_AUTH_REFRESH_MESSAGE
  return SCIENCEON_SEARCH_ERROR_MESSAGE
}

export function buildScienceOnSearchUrl(params: ScienceOnSearchParams) {
  const materialType = normalizeScienceOnMaterialType(params.material_type)
  const sp = new URLSearchParams()
  sp.set('q', normalizeScienceOnQuery(params.q))
  sp.set('material_type', materialType)
  sp.set('field', normalizeScienceOnField(params.field, materialType))
  const yearFrom = normalizeScienceOnYear(params.year_from)
  const yearTo = normalizeScienceOnYear(params.year_to)
  if (yearFrom !== null) sp.set('year_from', String(yearFrom))
  if (yearTo !== null) sp.set('year_to', String(yearTo))
  sp.set('sort', normalizeScienceOnSort(params.sort, materialType))
  sp.set('page', String(normalizeScienceOnPage(params.page)))
  sp.set('limit', String(normalizeScienceOnLimit(params.limit)))
  return `${SEARCH_ENDPOINT}?${sp.toString()}`
}

function retryAfterSeconds(response: Response) {
  const value = Number(response.headers.get('Retry-After'))
  if (!Number.isFinite(value) || value <= 0) return null
  return Math.min(300, Math.max(1, Math.floor(value)))
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError'
}

export async function fetchScienceOnSearch(
  params: ScienceOnSearchParams,
  options: { signal?: AbortSignal } = {},
): Promise<ScienceOnSearchResponse> {
  try {
    const response = await fetch(buildScienceOnSearchUrl(params), {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: options.signal,
    })
    if (!response.ok) {
      const retryAfter = retryAfterSeconds(response)
      return errorResponse(params, scienceOnErrorMessageForStatus(response.status), retryAfter)
    }
    return normalizeScienceOnSearchResponse(await response.json(), params)
  } catch (error) {
    if (isAbortError(error)) throw error
    if (error instanceof RangeError) return errorResponse(params, error.message)
    return errorResponse(params)
  }
}

export async function fetchScienceOnDetail(
  detailUrl: string,
  options: { signal?: AbortSignal } = {},
): Promise<ScienceOnDetail> {
  const safeUrl = safeScienceOnDetailUrl(detailUrl)
  if (!safeUrl) throw new ScienceOnRequestError(SCIENCEON_SEARCH_ERROR_MESSAGE, 400)

  try {
    const response = await fetch(safeUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: options.signal,
    })
    if (!response.ok) {
      throw new ScienceOnRequestError(
        scienceOnErrorMessageForStatus(response.status),
        response.status,
        retryAfterSeconds(response),
      )
    }
    const detail = normalizeScienceOnDetailResponse(await response.json())
    if (!detail) throw new ScienceOnRequestError(SCIENCEON_SEARCH_ERROR_MESSAGE, 502)
    return detail
  } catch (error) {
    if (isAbortError(error) || error instanceof ScienceOnRequestError) throw error
    throw new ScienceOnRequestError(SCIENCEON_SEARCH_ERROR_MESSAGE, 0)
  }
}
