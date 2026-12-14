import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { readLastValue, writeLastValue } from '@/lib/last-value'
import { useHorizontalScrollEdges } from '@/lib/use-scroll-edges'
import { scrollFadeStyle } from '@/lib/scroll-fade'
import { Action, Callout, EmptyState, ErrorState, LoadingState, PageToolbar, ResultMeta, SearchField, SourceNote } from '../system'
import { parseSections, getPreviewFromSections } from './sections'
import { deriveStructuredSearch } from '@/lib/search-utils'

type EntityStatus = 'ok' | 'error' | 'cached' | string

export type EntitySection = {
  title: string
  content: string
}

export type EntityItem = {
  id: number
  cropName: string
  title: string
  subtitle?: string
  summary: string
  sections: EntitySection[] | string
  registeredAt?: string
}

export type EntityDetail = EntityItem & {
  sections: EntitySection[]
}

export type EntityListParams = {
  crop?: string
  q?: string
  page?: number
  page_size?: number
}

export type EntityListResponse = {
  status?: EntityStatus
  message?: string
  items?: EntityItem[]
  total?: number
}

export type EntityDetailResponse = {
  status?: EntityStatus
  message?: string
  item?: EntityItem | null
}

export type EntitySectionTaxonomyItem = {
  label: string
  keywords: string[]
  highlight?: boolean
}

const isStringList = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

export type EntitySearchConfig = {
  kind: 'crop' | 'pest'
  pageLabel: string
  resultLabel: string
  searchPlaceholder: string
  categoryLabel: string
  sourceLabel: string
  emptyTitle: string
  emptyBody: string
  emptySteps: string[]
  detailNotice?: string
  historicalNotice?: {
    dataDate: string
    source: string
    notice: string
  }
  fetchCategories: () => Promise<string[]>
  fetchList: (params: EntityListParams) => Promise<EntityListResponse>
  fetchDetail: (id: number) => Promise<EntityDetailResponse>
  allowStructuredFallback?: boolean
  sectionTaxonomy?: EntitySectionTaxonomyItem[]
}

type FallbackNotice = {
  crop: string
  query: string
  total: number
}

const PAGE_SIZE = 20
/** 분류가 이보다 많으면 알약 줄 대신 고르기 칸(한 번에 4~12개를 넘는 선택지는 한눈에 안 들어온다) */
const CATEGORY_PILL_MAX = 12

function normalizeText(value: string) {
  return value.replace(/\s+/g, '').toLowerCase()
}

function getPreview(item: EntityItem) {
  return getPreviewFromSections(item.sections, item.summary)
}

function EntityEmptyState({ config, hasFilters, onReset }: { config: EntitySearchConfig; hasFilters: boolean; onReset: () => void }) {
  return (
    <EmptyState
      title={hasFilters ? `조건에 맞는 ${config.resultLabel} 정보가 없습니다` : config.emptyTitle}
      action={hasFilters ? <Action variant="secondary" onClick={onReset}>검색 조건 초기화</Action> : undefined}
    >
      {hasFilters ? '검색어를 줄이거나 필터를 전체로 바꿔 보세요.' : config.emptyBody}
    </EmptyState>
  )
}

/** 같은 이름 항목을 가르는 한 줄 — 앞 구역 제목 세 개(가지 → '특징 · 재배작형 · 병충해' / '가지 품종') */
function sectionHeadings(item: EntityItem) {
  return parseSections(item.sections).map((section) => section.title?.trim()).filter(Boolean).slice(0, 3).join(' · ')
}

function findTaxonomySection(sections: EntitySection[], item: EntitySectionTaxonomyItem) {
  const keywords = item.keywords.map(normalizeText)
  return sections.find((section) => {
    const haystack = normalizeText(`${section.title} ${section.content.slice(0, 80)}`)
    return keywords.some((keyword) => haystack.includes(keyword))
  })
}

// 원문 본문에는 "[ 원산지]" 같은 대괄호 소제목과 화살표 소제목이 본문
// 크기 그대로 섞여 있다. 줄 전체가 마커일 때만 소제목 스타일로 승격하고 마커 기호는 지운다.
// 원문 데이터는 불변 — 표시 계층에서만 변환한다(C1). 본문 중간 대괄호는 건드리지 않는다.
const BRACKET_MARKER = /^\s*\[\s*(.+?)\s*\]\s*$/
const SOURCE_ARROW_MARKER = String.fromCharCode(0x25b6)
const ARROW_MARKER = new RegExp(`^\\s*${SOURCE_ARROW_MARKER}\\s*(.+?)\\s*$`)

type ContentBlock = { type: 'section' | 'sub' | 'text'; text: string }

function parseMarkerBlocks(content: string): ContentBlock[] {
  const blocks: ContentBlock[] = []
  let buffer: string[] = []
  const flushText = () => {
    const text = buffer.join('\n').replace(/^\n+|\n+$/g, '')
    if (text.trim()) blocks.push({ type: 'text', text })
    buffer = []
  }
  for (const line of content.split('\n')) {
    const bracket = line.match(BRACKET_MARKER)
    const arrow = line.match(ARROW_MARKER)
    if (bracket) {
      flushText()
      blocks.push({ type: 'section', text: bracket[1] })
    } else if (arrow) {
      flushText()
      blocks.push({ type: 'sub', text: arrow[1] })
    } else {
      buffer.push(line)
    }
  }
  flushText()
  return blocks
}

function SectionContent({ content }: { content: string }) {
  const blocks = parseMarkerBlocks(content)
  if (!blocks.length) return null
  // 소제목은 본문과 같은 크기(디자인 토큰상 본문/제목 2단계뿐)라, 굵기·색으로 위계를 준다.
  return (
    <div className="mt-2">
      {blocks.map((block, index) => {
        if (block.type === 'section') {
          return (
            <p key={`section-${index}`} className="mt-4 font-semibold text-[var(--orfa-ink)] first:mt-0">
              {block.text}
            </p>
          )
        }
        if (block.type === 'sub') {
          return (
            <p key={`sub-${index}`} className="mt-3 font-semibold text-[var(--orfa-brand-deep)] first:mt-0">
              {block.text}
            </p>
          )
        }
        return (
          <p key={`text-${index}`} className="orfa-feature-card-body mt-3 whitespace-pre-line leading-relaxed text-[var(--orfa-text-soft)] first:mt-0">
            {block.text}
          </p>
        )
      })}
    </div>
  )
}

function renderDetailSections(config: EntitySearchConfig, sections: EntitySection[]) {
  if (!config.sectionTaxonomy?.length) {
    return sections.map((section, index) => (
      <article key={`${section.title}-${index}`} className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-white p-4">
        {section.title && <h3 className="orfa-feature-card-title text-[var(--orfa-ink)]">{section.title}</h3>}
        <SectionContent content={section.content} />
      </article>
    ))
  }

  const used = new Set<EntitySection>()
  const ordered = config.sectionTaxonomy.map((taxonomy) => {
    const section = findTaxonomySection(sections.filter((candidate) => !used.has(candidate)), taxonomy)
    if (section) used.add(section)
    return { taxonomy, section }
  })
  const leftovers = sections.filter((section) => !used.has(section))

  return (
    <>
      {/* 원문에 없는 항목은 '준비 중' 카드로 두지 않고 뺀다(미구현 문구 금지 — DESIGN.md §12) */}
      {ordered.flatMap(({ taxonomy, section }) => (section ? [{ taxonomy, section }] : [])).map(({ taxonomy, section }) => (
        <article
          key={taxonomy.label}
          className={`rounded-[var(--orfa-radius-panel)] border p-4 ${taxonomy.highlight ? 'border-[var(--orfa-brand-soft)] bg-[var(--orfa-brand-softer)]' : 'border-[var(--orfa-line)] bg-white'}`}
        >
          <p className="orfa-feature-card-label text-[var(--orfa-brand-deep)]">{taxonomy.label}</p>
          <SectionContent content={section.content} />
        </article>
      ))}
      {leftovers.map((section, index) => (
        <article key={`${section.title}-${index}`} className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-white p-4">
          {section.title && <h3 className="orfa-feature-card-title text-[var(--orfa-ink)]">{section.title}</h3>}
          <SectionContent content={section.content} />
        </article>
      ))}
    </>
  )
}

/** toolbarStart — 화면이 도구 줄 왼쪽에 두는 보기 전환(작물·병해충의 '재배 정보 | 병해충') */
export default function EntitySearch({ config, toolbarStart }: { config: EntitySearchConfig; toolbarStart?: ReactNode }) {
  const [items, setItems] = useState<EntityItem[]>([])
  const categoriesKey = `categories.${config.pageLabel}`
  const [categories, setCategories] = useState<string[]>(() => readLastValue(categoriesKey, isStringList) ?? [])
  const [loading, setLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [query, setQuery] = useState('')
  const [activeCrop, setActiveCrop] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [debouncedActiveCrop, setDebouncedActiveCrop] = useState('')
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [fallbackNotice, setFallbackNotice] = useState<FallbackNotice | null>(null)
  const [detail, setDetail] = useState<EntityDetail | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const requestIdRef = useRef(0)
  const detailRequestIdRef = useRef(0)

  useEffect(() => {
    let cancelled = false
    config.fetchCategories()
      .then((data) => {
        if (cancelled) return
        setCategories(data)
        if (data.length) writeLastValue(categoriesKey, data)
      })
      .catch(() => { if (!cancelled) setCategories([]) })
    return () => { cancelled = true }
  }, [config, categoriesKey])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(query)
      setDebouncedActiveCrop(activeCrop)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [activeCrop, query])

  const structuredSearch = useMemo(
    () => deriveStructuredSearch(debouncedQuery, categories, debouncedActiveCrop),
    [categories, debouncedActiveCrop, debouncedQuery],
  )

  useEffect(() => {
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    const isStale = () => requestIdRef.current !== requestId

    const loadItems = async () => {
      setLoading(true)
      setFallbackNotice(null)
      setErrorMessage('')

      try {
        const firstData = await config.fetchList({
          crop: structuredSearch.crop,
          q: structuredSearch.query,
          page,
          page_size: PAGE_SIZE,
        })
        if (isStale()) return

        if (firstData.status === 'error') {
          setItems([])
          setTotal(0)
          setErrorMessage(firstData.message || `${config.resultLabel} 정보를 불러오지 못했습니다.`)
          return
        }

        const firstItems = firstData.items || []
        const firstTotal = firstData.total || 0
        const shouldFallback = Boolean(
          config.allowStructuredFallback
            && structuredSearch.wasStructured
            && !debouncedActiveCrop
            && structuredSearch.crop
            && structuredSearch.query
            && firstTotal === 0,
        )

        if (shouldFallback) {
          const fallbackData = await config.fetchList({ crop: '', q: structuredSearch.query, page, page_size: PAGE_SIZE })
          if (isStale()) return
          if (fallbackData.status === 'error') {
            setItems([])
            setTotal(0)
            setErrorMessage(fallbackData.message || `${config.resultLabel} 전체 결과를 불러오지 못했습니다.`)
            return
          }
          const fallbackTotal = fallbackData.total || 0
          setItems(fallbackData.items || [])
          setTotal(fallbackTotal)
          setFallbackNotice({ crop: structuredSearch.crop, query: structuredSearch.query, total: fallbackTotal })
          return
        }

        setItems(firstItems)
        setTotal(firstTotal)
      } catch {
        if (isStale()) return
        setItems([])
        setTotal(0)
        setErrorMessage('네트워크 연결을 확인한 뒤 다시 불러와 주세요.')
      } finally {
        if (!isStale()) setLoading(false)
      }
    }

    void loadItems()
  }, [config, debouncedActiveCrop, page, reloadKey, structuredSearch.crop, structuredSearch.query, structuredSearch.wasStructured])

  const handleSearch = (value: string) => {
    setQuery(value)
    setPage(1)
    setDetail(null)
  }

  const handleCategoryFilter = (crop: string) => {
    if (!crop && structuredSearch.wasStructured && !activeCrop) {
      setQuery(structuredSearch.query)
      setActiveCrop('')
      setPage(1)
      return
    }
    setActiveCrop(crop === activeCrop ? '' : crop)
    setPage(1)
    setDetail(null)
  }

  const resetSearch = () => {
    setQuery('')
    setActiveCrop('')
    setDebouncedQuery('')
    setDebouncedActiveCrop('')
    setPage(1)
    setFallbackNotice(null)
    setDetail(null)
  }

  const openDetail = async (id: number) => {
    const requestId = detailRequestIdRef.current + 1
    detailRequestIdRef.current = requestId
    const isStale = () => detailRequestIdRef.current !== requestId
    setDetailLoading(true)
    setErrorMessage('')

    try {
      const data = await config.fetchDetail(id)
      if (isStale()) return
      if (data.status === 'error') {
        setErrorMessage(data.message || '상세 정보를 불러오지 못했습니다. 목록에서 다시 선택해 주세요.')
        return
      }
      if (data.item) {
        setDetail({ ...data.item, sections: parseSections(data.item.sections) })
      }
    } catch {
      if (!isStale()) setErrorMessage('상세 정보를 불러오지 못했습니다. 목록에서 다시 선택해 주세요.')
    } finally {
      if (!isStale()) setDetailLoading(false)
    }
  }

  const totalPages = Math.ceil(total / PAGE_SIZE)
  const effectiveCrop = fallbackNotice ? '' : structuredSearch.crop
  const hasFilters = Boolean(query.trim() || activeCrop || fallbackNotice)

  if (detail) {
    return (
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => setDetail(null)}
          className="-ml-2 inline-flex h-9 items-center gap-1 rounded-lg px-2 text-label text-subtle hover:bg-muted"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          목록으로
        </button>

        <article className="rounded-xl border border-border bg-card p-5 max-md:p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {detail.cropName && (
              <span className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-brand-softer)] px-3 py-1 orfa-feature-card-label text-[var(--orfa-brand-deep)] ring-1 ring-[var(--orfa-brand-soft)]">
                {detail.cropName}
              </span>
            )}
            <span className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] px-3 py-1 orfa-feature-card-label text-[var(--orfa-muted)] ring-1 ring-[var(--orfa-line)]">
              {config.sourceLabel}{detail.registeredAt ? ` · ${detail.registeredAt}` : ''}
            </span>
          </div>
          <h2 className="orfa-page-title text-[var(--orfa-ink)]">{detail.title}</h2>
          {detail.subtitle && <p className="orfa-feature-card-body mt-1 text-[var(--orfa-text-soft)]">{detail.subtitle}</p>}
          {detail.summary && <p className="orfa-feature-card-body mt-3 leading-relaxed text-[var(--orfa-text-soft)]">{detail.summary}</p>}
          {config.detailNotice && (
            <p className="mt-4 rounded-[var(--orfa-radius-control)] border border-[var(--orfa-warning-line)] bg-[var(--orfa-warning-soft)] px-3 py-2 orfa-feature-card-body text-[var(--orfa-warning)]">
              {config.detailNotice}
            </p>
          )}
        </article>

        <section aria-label={`${detail.title} 상세 정보`} className="grid gap-3">
          {renderDetailSections(config, detail.sections)}
        </section>
      </div>
    )
  }

  // 같은 이름이 둘 이상이면(예: 가지 — 재배 특징 / 가지 품종) 구역 제목으로 구별해 보여 준다
  const duplicateTitles = new Set(items.map((item) => item.title).filter((title, index, all) => all.indexOf(title) !== index))

  return (
    <div>
      <PageToolbar
        start={toolbarStart}
        end={<SearchField value={query} onChange={handleSearch} placeholder={config.searchPlaceholder} label={`${config.pageLabel} 검색`} />}
      >
      {categories.length > CATEGORY_PILL_MAX ? (
        // 작물이 많으면(작물 59개) 가로로 넘기는 알약 대신 고르기 칸 하나 — 글자를 쳐서 바로 찾는다
        <label className="flex flex-wrap items-center gap-2 text-label text-muted-foreground">
          {config.categoryLabel.replace(/ 필터$/, '')}
          <select value={effectiveCrop} onChange={(e) => handleCategoryFilter(e.target.value)} aria-label={`${config.categoryLabel}`}
            className="orfa-control h-11 min-w-[11rem] cursor-pointer rounded-lg border border-border bg-background px-3 text-body text-foreground">
            <option value="">전체 ({categories.length.toLocaleString('ko-KR')}개)</option>
            {categories.map((crop) => <option key={crop} value={crop}>{crop}</option>)}
          </select>
          {effectiveCrop ? <button type="button" onClick={() => handleCategoryFilter('')} className="inline-flex h-11 items-center rounded-md px-2 text-label text-muted-foreground hover:bg-muted hover:text-foreground">전체로</button> : null}
        </label>
      ) : categories.length ? (
        <CategoryPillRow label={`${config.categoryLabel} 필터`}>
          {['', ...categories].map((crop) => {
            const active = crop ? effectiveCrop === crop : !effectiveCrop
            return (
              <button
                key={crop || 'all'}
                type="button"
                aria-pressed={active}
                onClick={() => handleCategoryFilter(crop)}
                className={`h-8 shrink-0 rounded-full px-3 text-label transition-[background-color,color] duration-150 max-md:h-11 max-md:min-w-11 ${active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
              >
                {crop || '전체'}
              </button>
            )
          })}
        </CategoryPillRow>
      ) : null}
      </PageToolbar>

      {fallbackNotice && (
        <Callout className="mt-4" tone="neutral" title="작물 전체에서 다시 찾았습니다">
          {fallbackNotice.crop}에는 결과가 없어 전체에서 ‘{fallbackNotice.query}’ {fallbackNotice.total.toLocaleString('ko-KR')}건을 보여 줍니다.
        </Callout>
      )}

      {errorMessage ? (
        <ErrorState
          className="mt-5"
          title={`${config.resultLabel} 정보를 불러오지 못했습니다`}
          action={<Action variant="secondary" onClick={() => setReloadKey((key) => key + 1)}>다시 불러오기</Action>}
        >
          {errorMessage}
        </ErrorState>
      ) : null}

      <section aria-label={`${config.resultLabel} 결과`}>
        <ResultMeta count={total} loading={loading} />
        {loading ? (
          <LoadingState label={`${config.resultLabel}을 불러오는 중`} lines={6} />
        ) : items.length === 0 ? (
          <EntityEmptyState config={config} hasFilters={hasFilters} onReset={resetSearch} />
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {items.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => void openDetail(item.id)}
                  disabled={detailLoading}
                  className="flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-muted/50 disabled:cursor-wait"
                >
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-semibold text-foreground">{item.title}</span>
                      {item.cropName && item.cropName !== item.title ? <span className="text-label text-muted-foreground">{item.cropName}</span> : null}
                    </span>
                    {item.subtitle && item.subtitle !== item.cropName ? <span className="block text-label text-muted-foreground">{item.subtitle}</span> : null}
                    {!item.subtitle && duplicateTitles.has(item.title) ? <span className="block text-label text-muted-foreground">{sectionHeadings(item)}</span> : null}
                    <span className="mt-1 line-clamp-2 block text-label text-subtle">{getPreview(item) || item.summary || ''}</span>
                  </span>
                  <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        {totalPages > 1 && (
          <div className="mt-5 flex items-center justify-center gap-2" aria-label="페이지 이동">
            <button
              type="button"
              onClick={() => setPage((value) => Math.max(1, value - 1))}
              disabled={page === 1 || loading}
              className="orfa-press inline-flex min-h-11 min-w-11 items-center justify-center rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line-strong)] bg-white text-[var(--orfa-text-soft)] disabled:cursor-not-allowed disabled:text-[var(--orfa-placeholder)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="이전 페이지"
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
            </button>
            <span className="orfa-control text-[var(--orfa-text-soft)]">
              {page.toLocaleString('ko-KR')} / {totalPages.toLocaleString('ko-KR')}
            </span>
            <button
              type="button"
              onClick={() => setPage((value) => Math.min(totalPages, value + 1))}
              disabled={page === totalPages || loading}
              className="orfa-press inline-flex min-h-11 min-w-11 items-center justify-center rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line-strong)] bg-white text-[var(--orfa-text-soft)] disabled:cursor-not-allowed disabled:text-[var(--orfa-placeholder)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              aria-label="다음 페이지"
            >
              <ChevronRight className="size-4" aria-hidden="true" />
            </button>
          </div>
        )}
      </section>

      {config.historicalNotice ? (
        <SourceNote>{config.historicalNotice.source} · {config.historicalNotice.dataDate} 공개자료라 품종 등록·재배 정보는 최신 공식자료와 다를 수 있습니다.</SourceNote>
      ) : config.sourceLabel ? <SourceNote>{config.sourceLabel}</SourceNote> : null}
    </div>
  )
}

/** 분류 알약 줄 — 휴대폰에서 넘치면 옆으로 밀고, 더 밀 수 있는 쪽 끝을 흐리게(merged #77) */
function CategoryPillRow({ label, children }: { label: string; children: ReactNode }) {
  const { ref, canScrollLeft, canScrollRight } = useHorizontalScrollEdges<HTMLDivElement>()
  return (
    <div ref={ref} className="flex w-full min-w-0 scroll-px-8 gap-1 overflow-x-auto pb-1" role="group" aria-label={label} style={scrollFadeStyle(canScrollLeft, canScrollRight)}>
      {children}
    </div>
  )
}
