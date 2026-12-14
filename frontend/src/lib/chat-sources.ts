export type SourceKind = 'pdf' | 'note' | 'web' | 'data'

export interface SourceItem {
  index: number
  filename: string
  page_start: number
  page_end: number
  label: string
  kind?: SourceKind
  url?: string
  publisher?: string
  trust_level?: string
  checked_at?: string
  source_group?: string
  snippet?: string
}

function getString(value: unknown) {
  return typeof value === 'string' ? value.trim() : ''
}

function getNumber(value: unknown) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return 0
}

function getSourceKind(value: unknown): SourceKind | undefined {
  // 'data' = 사이드바 실시간 조회(function calling) 결과 — backend/chat/tools.py as_source
  if (value === 'note' || value === 'web' || value === 'pdf' || value === 'data') return value
  return undefined
}

function buildFallbackLabel(source: Record<string, unknown>, pageStart: number, pageEnd: number) {
  const explicitLabel = getString(source.label) || getString(source.title) || getString(source.name)
  if (explicitLabel) return explicitLabel

  const filename = getString(source.filename)
  if (!filename) return '출처 자료'

  if (!pageStart) return filename
  const pageSuffix = pageEnd && pageEnd !== pageStart ? `, p.${pageStart}-${pageEnd}` : `, p.${pageStart}`
  return `${filename}${pageSuffix}`
}

export function normalizeSources(rawSources: unknown): SourceItem[] {
  if (!Array.isArray(rawSources)) return []

  return rawSources.map((raw, fallbackIndex) => {
    const source = (raw && typeof raw === 'object') ? raw as Record<string, unknown> : {}
    const pageStart = getNumber(source.page_start)
    const pageEnd = getNumber(source.page_end)
    const filename = getString(source.filename)
    const url = getString(source.url)

    return {
      index: getNumber(source.index) || fallbackIndex + 1,
      filename,
      page_start: pageStart,
      page_end: pageEnd,
      label: buildFallbackLabel(source, pageStart, pageEnd),
      kind: getSourceKind(source.kind),
      url: url || undefined,
      publisher: getString(source.publisher) || undefined,
      trust_level: getString(source.trust_level) || undefined,
      checked_at: getString(source.checked_at) || undefined,
      source_group: getString(source.source_group) || undefined,
      snippet: getString(source.snippet) || undefined,
    }
  })
}
