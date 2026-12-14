import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Copy, Download, ExternalLink, FileText, Search, SlidersHorizontal } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  fetchScienceOnDetail,
  fetchScienceOnSearch,
  ScienceOnRequestError,
  SCIENCEON_MAX_PAGE,
  SCIENCEON_QUERY_MAX_LENGTH,
  SCIENCEON_SEARCH_ERROR_MESSAGE,
  SCIENCEON_SOURCE_LABEL,
} from '@/api/scienceon'
import {
  scienceOnBibTeX,
  scienceOnExportFilename,
  scienceOnPlainCitation,
  scienceOnRis,
} from '@/lib/scienceon-citation'
import {
  parseScienceOnSearchState,
  scienceOnSearchPath,
  type ScienceOnSearchState,
} from '@/lib/scienceon-search-state'
import { yearRangeErrors, yearValue } from '@/lib/research-year-range'
import type {
  ScienceOnDetail,
  ScienceOnDocumentType,
  ScienceOnFacetItem,
  ScienceOnLinkedDocumentCollection,
  ScienceOnMaterialType,
  ScienceOnSearchField,
  ScienceOnSearchItem,
  ScienceOnSearchResponse,
  ScienceOnSort,
} from '@/types/scienceon'
import { EmptyState, PageFrame, SourceNote, actionVariants } from '../system'

const PAGE_TITLE = '논문·연구자료 · ORFA'
const DEFAULT_PAGE_TITLE = 'ORFA | 유기농업 AI 어시스턴트'
const PAGE_SIZE = 10
const NO_RESULTS_MESSAGE = '검색 결과가 없습니다. 다른 검색어로 다시 찾아보세요.'

const COMMON_FIELD_OPTIONS: { value: ScienceOnSearchField; label: string }[] = [
  { value: 'all', label: '전체' },
  { value: 'title', label: '제목' },
  { value: 'author', label: '저자' },
  { value: 'abstract', label: '초록' },
  { value: 'keyword', label: '키워드' },
  { value: 'publisher', label: '발행기관' },
]
const ARTICLE_FIELD_OPTIONS: { value: ScienceOnSearchField; label: string }[] = [
  ...COMMON_FIELD_OPTIONS,
  { value: 'doi', label: 'DOI' },
  { value: 'issn', label: 'ISSN' },
]
const COMMON_SORT_OPTIONS: { value: ScienceOnSort; label: string }[] = [
  { value: 'relevance', label: '정확도순' },
  { value: 'latest', label: '최신순' },
  { value: 'title', label: '제목순' },
]

const ARTICLE_SORT_OPTIONS: { value: ScienceOnSort; label: string }[] = [
  ...COMMON_SORT_OPTIONS,
  { value: 'journal', label: '학술지순' },
]
const REPORT_SORT_OPTIONS: { value: ScienceOnSort; label: string }[] = [
  ...COMMON_SORT_OPTIONS,
  { value: 'author', label: '저자순' },
]

type SearchRequest = ScienceOnSearchState

type FacetSelection = {
  documentType: string
  publishedYear: string
  source: string
}

const EMPTY_FACET_SELECTION: FacetSelection = {
  documentType: '',
  publishedYear: '',
  source: '',
}

const DOCUMENT_TYPE_LABELS: Record<ScienceOnDocumentType, string> = {
  domestic_article: '국내 논문',
  international_article: '국외 논문',
  conference_paper: '학술대회 자료',
  thesis: '학위논문',
  national_rd_report: '국가 연구개발보고서',
  analysis_report: '과학기술 분석자료',
  other: '기타 자료',
}

type SearchError = {
  message: string
  status?: number
  retryAfterSeconds?: number
}

function formatCount(value: number) {
  return value.toLocaleString('ko-KR')
}

function formatPublishedDate(publishedDate: string, publishedYear: string) {
  const date = publishedDate.trim()
  if (/^\d{8}$/.test(date)) {
    return `${date.slice(0, 4)}.${date.slice(4, 6)}.${date.slice(6, 8)}`
  }
  if (/^\d{4}[-./]\d{1,2}(?:[-./]\d{1,2})?$/.test(date)) {
    return date.replace(/[-/]/g, '.')
  }
  if (/^\d{4}$/.test(date)) return date
  return publishedYear.trim()
}

function ResearchSkeletonList() {
  return (
    <ul className="divide-y divide-border rounded-xl border border-border bg-card" aria-hidden="true">
      {Array.from({ length: 5 }).map((_, index) => (
        <li key={index} className="px-5 py-4"><div className="h-[96px] rounded-md bg-[var(--orfa-tint)]" /></li>
      ))}
    </ul>
  )
}

function InitialResearchState() {
  return <EmptyState title="검색어를 입력해 주세요">논문·연구보고서를 제목·저자·초록·키워드로 찾습니다.</EmptyState>
}

function ResearchErrorState({ error, onRetry }: { error: SearchError; onRetry: () => void }) {
  return (
    <section role="alert" className="orfa-panel border-[var(--orfa-danger-line)] bg-[var(--orfa-danger-soft)] px-5 py-5">
      <h2 className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">{error.message}</h2>
      {error.retryAfterSeconds ? (
        <p className="mt-1 text-[1.0625rem] text-[var(--orfa-text-soft)]">
          약 {formatCount(error.retryAfterSeconds)}초 뒤 다시 시도해 주세요.
        </p>
      ) : null}
      <button
        type="button"
        onClick={onRetry}
        className="orfa-press mt-3 inline-flex min-h-11 items-center justify-center rounded-[var(--orfa-radius-control)] bg-[var(--orfa-brand)] px-4 text-[1.0625rem] font-medium text-white hover:bg-[var(--orfa-brand-deep)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
      >
        다시 불러오기
      </button>
    </section>
  )
}

function ResearchEmptyState() {
  return (
    <section className="orfa-panel px-5 py-6" role="status">
      <h2 className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">검색 결과가 없습니다</h2>
      <p className="mt-1 text-[1.125rem] leading-relaxed text-[var(--orfa-text-soft)]">{NO_RESULTS_MESSAGE}</p>
    </section>
  )
}

/** span — 넓은 화면(6칸 격자)에서 차지하는 칸 수. 6이면 한 줄 전체 */
function DetailRow({ label, value, numeric = false, span = 2 }: { label: string; value: string; numeric?: boolean; span?: 1 | 2 | 3 | 6 }) {
  if (!value) return null
  return (
    <div className={`orfa-research-detail-row orfa-span-${span} grid gap-1`}>
      <dt className="text-label font-normal text-muted-foreground">{label}</dt>
      <dd className={`${numeric ? 'orfa-numeric ' : ''}min-w-0 break-words`}>{value}</dd>
    </div>
  )
}

function downloadCitationFile(detail: ScienceOnDetail, format: 'ris' | 'bib') {
  const content = format === 'ris' ? scienceOnRis(detail) : scienceOnBibTeX(detail)
  const blob = new Blob([format === 'ris' ? `\ufeff${content}` : content], {
    type: format === 'ris' ? 'application/x-research-info-systems;charset=utf-8' : 'application/x-bibtex;charset=utf-8',
  })
  const objectUrl = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = objectUrl
  anchor.download = scienceOnExportFilename(detail, format)
  anchor.hidden = true
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 0)
}

function CitationActions({ detail }: { detail: ScienceOnDetail }) {
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'error'>('idle')

  const copyCitation = async () => {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable')
      await navigator.clipboard.writeText(scienceOnPlainCitation(detail))
      setCopyStatus('copied')
    } catch {
      setCopyStatus('error')
    }
  }

  const actionClass = 'orfa-press inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-3 text-[1.0625rem] font-medium text-[var(--orfa-ink-soft)] hover:bg-[var(--orfa-tint)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]'
  return (
    <section className="mt-3 border-t border-[var(--orfa-line)] pt-3" aria-label="서지 저장 및 내보내기">
      <h5 className="text-[1.0625rem] font-semibold text-[var(--orfa-ink-soft)]">서지 저장·내보내기</h5>
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" onClick={copyCitation} className={actionClass}>
          <Copy className="size-4" strokeWidth={1.8} aria-hidden="true" />
          서지정보 복사
        </button>
        <button type="button" onClick={() => downloadCitationFile(detail, 'ris')} className={actionClass}>
          <Download className="size-4" strokeWidth={1.8} aria-hidden="true" />
          RIS 저장
        </button>
        <button type="button" onClick={() => downloadCitationFile(detail, 'bib')} className={actionClass}>
          <Download className="size-4" strokeWidth={1.8} aria-hidden="true" />
          BibTeX 저장
        </button>
      </div>
      <p className="mt-1 text-[1.0625rem] text-[var(--orfa-muted)]" role="status" aria-live="polite">
        {copyStatus === 'copied' ? '서지정보를 클립보드에 복사했습니다.' : null}
        {copyStatus === 'error' ? '복사하지 못했습니다. RIS 또는 BibTeX 파일을 이용해 주세요.' : null}
      </p>
    </section>
  )
}

function LinkedDocumentsSection({
  label,
  collection,
}: {
  label: string
  collection: ScienceOnLinkedDocumentCollection
}) {
  if (!collection.items.length) return null
  return (
    <details className="mt-3 border-t border-[var(--orfa-line)] pt-3">
      <summary className="cursor-pointer text-[1.0625rem] font-semibold text-[var(--orfa-ink-soft)] outline-none marker:text-[var(--orfa-brand)] focus-visible:rounded-[var(--orfa-radius-control)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]">
        {label} {formatCount(collection.total_count)}건
      </summary>
      {collection.truncated ? (
        <p className="mt-1 text-[1.0625rem] text-[var(--orfa-muted)]">상위 {formatCount(collection.items.length)}건을 표시합니다.</p>
      ) : null}
      <ol className="mt-2 grid gap-2">
        {collection.items.map((linked, index) => {
          const sourceHref = linked.fulltext_open_url || linked.fulltext_url || linked.source_open_url || linked.source_url
          const volumeIssue = linked.volume && linked.issue ? `${linked.volume}(${linked.issue})` : linked.volume || linked.issue
          const metadata = [linked.authors, linked.journal, linked.published_year, volumeIssue, linked.pages].filter(Boolean)
          return (
            <li key={`${linked.title}-${linked.published_year}-${index}`} className="rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-3 py-2.5">
              <h6 className="break-words text-[1.0625rem] font-semibold leading-snug text-[var(--orfa-ink)]">{linked.title}</h6>
              {metadata.length ? <p className="mt-1 break-words text-[1.0625rem] text-[var(--orfa-text-soft)]">{metadata.join(' · ')}</p> : null}
              {linked.doi ? <p className="orfa-numeric mt-1 break-all text-[1.0625rem] text-[var(--orfa-muted)]">DOI {linked.doi}</p> : null}
              {sourceHref ? (
                <a
                  href={sourceHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex min-h-11 items-center gap-1 text-[1.0625rem] font-semibold text-[var(--orfa-brand-deep)] underline underline-offset-2 focus-visible:rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
                >
                  ScienceON에서 확인
                  <ExternalLink className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                  <span className="sr-only">(새 창 열림)</span>
                </a>
              ) : null}
            </li>
          )
        })}
      </ol>
    </details>
  )
}

function ResearchDetailDisclosure({ item, actions }: { item: ScienceOnSearchItem; actions?: ReactNode }) {
  const [open, setOpen] = useState(false)
  const [loading, setLoading] = useState(false)
  const [detail, setDetail] = useState<ScienceOnDetail | null>(null)
  const [error, setError] = useState<SearchError | null>(null)
  const controllerRef = useRef<AbortController | null>(null)
  const detailHeadingRef = useRef<HTMLHeadingElement | null>(null)
  const focusAfterLoadRef = useRef(false)

  useEffect(() => () => controllerRef.current?.abort(), [])
  useLayoutEffect(() => {
    if (!open || !detail || !focusAfterLoadRef.current) return
    focusAfterLoadRef.current = false
    detailHeadingRef.current?.focus({ preventScroll: true })
  }, [detail, open])

  if (!item.detail_url) return actions ? <div className="mt-2 flex flex-wrap gap-2">{actions}</div> : null

  const requestDetail = () => {
    const controller = new AbortController()
    controllerRef.current?.abort()
    controllerRef.current = controller
    setLoading(true)
    fetchScienceOnDetail(item.detail_url, { signal: controller.signal })
      .then((response) => {
        if (controllerRef.current !== controller) return
        setDetail(response)
        setError(null)
      })
      .catch((fetchError: unknown) => {
        if (fetchError instanceof Error && fetchError.name === 'AbortError') return
        if (controllerRef.current === controller) {
          setError(
            fetchError instanceof ScienceOnRequestError
              ? {
                  message: fetchError.message,
                  status: fetchError.status,
                  retryAfterSeconds: fetchError.retryAfterSeconds ?? undefined,
                }
              : { message: fetchError instanceof Error ? fetchError.message : SCIENCEON_SEARCH_ERROR_MESSAGE },
          )
        }
      })
      .finally(() => {
        if (controllerRef.current === controller) setLoading(false)
      })
  }

  const loadDetail = () => {
    if (open) {
      setOpen(false)
      focusAfterLoadRef.current = false
      controllerRef.current?.abort()
      return
    }
    setOpen(true)
    focusAfterLoadRef.current = true
    if (!detail && !loading) {
      requestDetail()
    }
  }

  return (
    <div className="mt-2">
      {/* 상세정보·원문·ScienceON — 한 줄 단추 묶음. 목록 한 줄마다 주 단추(검정)를 두지 않는다 */}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          onClick={loadDetail}
          aria-expanded={open}
          className={actionVariants({ variant: 'secondary', size: 'md' })}
        >
          {open ? '상세정보 닫기' : '상세정보 보기'}
        </button>
        {actions}
      </div>
      {open ? (
        <div className="mt-3 rounded-lg bg-muted p-4" aria-live="polite">
          {loading ? <p className="text-[1.0625rem] text-[var(--orfa-muted)]">상세정보를 불러오는 중입니다…</p> : null}
          {error ? (
            <div role="alert">
              <p className="text-[1.0625rem] text-[var(--orfa-text-soft)]">{error.message}</p>
              {error.retryAfterSeconds ? (
                <p className="mt-1 text-[1.0625rem] text-[var(--orfa-text-soft)]">
                  약 {formatCount(error.retryAfterSeconds)}초 뒤 다시 시도해 주세요.
                </p>
              ) : null}
              {error.status !== 404 ? (
                <button
                  type="button"
                  onClick={() => {
                    if (loading) return
                    focusAfterLoadRef.current = true
                    setDetail(null)
                    requestDetail()
                  }}
                  aria-disabled={loading}
                  className="mt-2 text-[1.0625rem] font-medium text-[var(--orfa-brand-deep)] underline underline-offset-2"
                >
                  {loading ? '상세정보 다시 불러오는 중' : '상세정보 다시 불러오기'}
                </button>
              ) : null}
            </div>
          ) : null}
          {detail ? (
            <div>
              <h4
                ref={detailHeadingRef}
                tabIndex={-1}
                className="text-[1.0625rem] font-semibold text-[var(--orfa-ink-soft)] outline-none"
              >
                상세 서지정보
              </h4>
              <dl className="orfa-research-meta mt-2 grid gap-x-8 gap-y-1 text-body leading-relaxed text-foreground">
                <DetailRow label="소속기관" value={detail.affiliation} span={3} />
                <DetailRow label="권·호" value={[detail.volume, detail.issue].filter(Boolean).join(' · ')} numeric span={1} />
                <DetailRow label="쪽" value={detail.pages} numeric span={1} />
                <DetailRow label="ISSN" value={detail.issn} numeric span={1} />
                <DetailRow label="ISBN" value={detail.isbn} numeric span={2} />
                {!item.abstract ? <DetailRow label="초록" value={detail.abstract} span={6} /> : null}
                {!item.keywords ? <DetailRow label="키워드" value={detail.keywords} span={6} /> : null}
              </dl>
              <CitationActions detail={detail} />
              <LinkedDocumentsSection label="관련 문헌" collection={detail.related_documents} />
              <LinkedDocumentsSection label="이 자료를 인용한 문헌" collection={detail.citing_documents} />
              <LinkedDocumentsSection label="참고문헌" collection={detail.reference_documents} />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function documentTypeLabel(documentType: ScienceOnDocumentType, materialType: ScienceOnMaterialType) {
  if (documentType === 'other') return materialType === 'report' ? '연구보고서' : '논문'
  return DOCUMENT_TYPE_LABELS[documentType]
}

const FACET_PREVIEW = 4

function ResultFacetGroup({
  label,
  items,
  value,
  formatValue,
  onChange,
}: {
  label: string
  items: ScienceOnFacetItem[]
  value: string
  formatValue?: (value: string) => string
  onChange: (value: string) => void
}) {
  const [all, setAll] = useState(false)
  if (!items.length) return null
  // 한 묶음에 4개까지만 먼저(고른 값은 늘 보이게) — 나머지는 '더 보기'
  const shown = all ? items : items.filter((item, index) => index < FACET_PREVIEW || item.value === value)
  const more = items.length - shown.length
  return (
    <div className="grid gap-1.5">
      <span className="text-label text-muted-foreground">{label}</span>
      <div className="flex flex-wrap gap-1.5">
        {shown.map((item) => {
          const active = value === item.value
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              onClick={() => onChange(active ? '' : item.value)}
              className={`orfa-press min-h-8 max-w-full rounded-full px-3 text-left text-label transition-[background-color,color] duration-150 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)] max-md:min-h-11 ${active ? 'bg-primary text-primary-foreground' : 'bg-muted text-subtle hover:text-foreground'}`}
            >
              <span className="break-words">{formatValue ? formatValue(item.value) : item.value}</span>
              <span className={`orfa-numeric ml-1 ${active ? 'text-primary-foreground/80' : 'text-muted-foreground'}`}>{formatCount(item.count)}</span>
            </button>
          )
        })}
        {more > 0 ? (
          <button type="button" onClick={() => setAll(true)} className="min-h-8 rounded-full px-3 text-label text-foreground underline-offset-4 hover:underline max-md:min-h-11">
            {more}개 더 보기
          </button>
        ) : null}
      </div>
    </div>
  )
}

function ResearchFacets({
  data,
  selection,
  visibleCount,
  onChange,
}: {
  data: ScienceOnSearchResponse
  selection: FacetSelection
  visibleCount: number
  onChange: (selection: FacetSelection) => void
}) {
  const pageCount = data.items.length
  const facetGroups = [data.facets.document_types, data.facets.published_years, data.facets.sources]
  const useful = facetGroups.some((items) => items.length > 1 || items.some((item) => item.count < pageCount))
  const active = Boolean(selection.documentType || selection.publishedYear || selection.source)
  const [open, setOpen] = useState(active)
  const [prevActive, setPrevActive] = useState(active)
  if (active !== prevActive) {
    // 예전 <details open={active || undefined}>와 같게 — 고르면 펼치고, 모두 풀면 접는다
    setPrevActive(active)
    setOpen(active)
  }
  const panelId = useId()
  const toggleRef = useRef<HTMLButtonElement>(null)
  if (!useful) return null
  // 처음에는 접어 둔다(좁히기 알약이 결과를 화면 아래로 밀지 않게) — 고른 값이 있으면 펼친 채
  // <details>/<summary> 대신 제목 안 펼침 단추(아코디언 패턴) — summary 안의 제목·'좁히기 해제' 단추는
  // 화면 읽기 프로그램에서 단추 속 단추가 되어 닿지 못했다. 줄 모양(제목 왼쪽, 해제 단추 오른쪽·좁으면 다음 줄)은 그대로.
  return (
    <div className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-white px-4 py-2">
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-2">
        <h2 className="grow text-subheading text-foreground">
          <button
            ref={toggleRef}
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((value) => !value)}
            className="inline-flex min-h-11 w-full cursor-pointer items-center gap-1.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
          >
            <ChevronRight aria-hidden="true" className={`size-4 text-muted-foreground transition-[rotate] duration-150 ${open ? 'rotate-90' : ''}`} />
            현재 페이지에서 좁히기
            <span className="text-label font-normal text-muted-foreground">· 현재 페이지 {formatCount(pageCount)}건 중 {formatCount(visibleCount)}건 표시</span>
          </button>
        </h2>
        {active ? (
          <button
            type="button"
            // 누른 단추가 사라지므로 초점을 제목 단추로 옮긴다(body로 떨어지지 않게)
            onClick={() => { onChange(EMPTY_FACET_SELECTION); toggleRef.current?.focus() }}
            className="orfa-press min-h-9 rounded-[var(--orfa-radius-control)] px-3 text-label font-medium text-[var(--orfa-brand-deep)] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)] max-md:min-h-11"
          >
            좁히기 해제
          </button>
        ) : null}
      </div>
      <div id={panelId} hidden={!open} className="mb-2 mt-2 grid gap-3">
        <ResultFacetGroup
          label="자료 구분"
          items={data.facets.document_types}
          value={selection.documentType}
          formatValue={(value) => documentTypeLabel(value as ScienceOnDocumentType, data.material_type)}
          onChange={(documentType) => onChange({ ...selection, documentType })}
        />
        <ResultFacetGroup
          label="발행 연도"
          items={data.facets.published_years}
          value={selection.publishedYear}
          onChange={(publishedYear) => onChange({ ...selection, publishedYear })}
        />
        <ResultFacetGroup
          label="학술지·발행기관"
          items={data.facets.sources}
          value={selection.source}
          onChange={(source) => onChange({ ...selection, source })}
        />
      </div>
    </div>
  )
}

const SUPPORTS_UNTIL_FOUND = typeof HTMLElement !== 'undefined' && 'onbeforematch' in HTMLElement.prototype

function ResearchResultCard({ item }: { item: ScienceOnSearchItem }) {
  const published = formatPublishedDate(item.published_date, item.published_year)
  const hasDetails = Boolean(item.abstract || item.keywords)
  const fulltextHref = item.fulltext_open_url || item.fulltext_url
  const sourceHref = item.source_open_url || item.source_url
  // 한 줄 서지 — 유형 · 학술지(없으면 발행기관) · 발행일 · 쪽. 저자는 둘째 줄, DOI는 셋째 줄.
  const venue = item.journal || item.publisher
  // 쪽수 값이 이미 'p.'·'쪽'을 달고 오면(학위논문 'vi, 81 p.') 단위를 다시 붙이지 않는다
  // 'pp.38-43'처럼 앞에 붙어 와도 마찬가지(2026-11: 'pp.38-43쪽'으로 겹쳐 보였다)
  const pages = item.pages ? (/(^\s*pp?\.)|([p쪽]\.?\s*$)/i.test(item.pages.trim()) ? item.pages.trim() : `${item.pages}쪽`) : ''
  // DOI는 주소 앞부분(https://doi.org/)을 빼고 번호만 — 서지 줄이 짧아진다
  const doi = item.doi ? item.doi.trim().replace(/^https?:\/\/(dx\.)?doi\.org\//i, '') : ''
  const metaLine = [documentTypeLabel(item.document_type, item.material_type), venue, published, pages].filter(Boolean)
  const authors = item.authors ? item.authors.split(/\s*;\s*/).filter(Boolean).join(' · ') : ''
  // 한 건 높이를 줄인다(2026-11: 약 205px → 한 화면 4건) — DOI는 서지 줄 끝, 저자는 한 줄,
  // '초록·키워드 보기'는 따로 한 줄을 쓰지 않고 단추 줄에 함께 둔다.
  const [abstractOpen, setAbstractOpen] = useState(false)
  const abstractId = useId()
  // 접힌 초록·키워드도 찾기(Ctrl+F)에 걸리게 hidden="until-found"로 숨겨 둔다 — 찾으면 브라우저가 펼치고 beforematch를 보낸다.
  // 지원하지 않는 브라우저(Safari)는 예전처럼 펼칠 때만 그린다(처음부터 다 펼치면 한 건이 길어진다 — DESIGN §8).
  const abstractRef = useRef<HTMLDivElement>(null)
  const renderAbstract = hasDetails && (SUPPORTS_UNTIL_FOUND || abstractOpen)
  useLayoutEffect(() => {
    const el = abstractRef.current
    if (!el || !SUPPORTS_UNTIL_FOUND) return
    if (abstractOpen) el.removeAttribute('hidden')
    else el.setAttribute('hidden', 'until-found')
  }, [abstractOpen, renderAbstract])
  useEffect(() => {
    const el = abstractRef.current
    if (!el || !SUPPORTS_UNTIL_FOUND) return
    const reveal = () => setAbstractOpen(true)
    el.addEventListener('beforematch', reveal)
    return () => el.removeEventListener('beforematch', reveal)
  }, [renderAbstract])
  const abstractToggle = hasDetails ? (
    <button type="button" aria-expanded={abstractOpen} aria-controls={renderAbstract ? abstractId : undefined} onClick={() => setAbstractOpen((v) => !v)}
      className={actionVariants({ variant: 'ghost', size: 'md' })}>
      <ChevronRight aria-hidden="true" className={`size-4 text-muted-foreground transition-[rotate] duration-150 ${abstractOpen ? 'rotate-90' : ''}`} />
      초록·키워드 보기
    </button>
  ) : null
  return (
    <li className="px-5 py-4 max-md:px-4">
      <article className="@container min-w-0">
        <h3 className="min-w-0 text-subheading leading-snug text-foreground">{item.title}</h3>
        <p className="mt-1 break-words text-label font-normal text-muted-foreground">
          {metaLine.join(' · ')}
          {doi ? <span className="orfa-numeric break-all">{metaLine.length ? ' · ' : ''}DOI {doi}</span> : null}
        </p>
        {authors ? <p className="mt-0.5 line-clamp-1 break-words text-body text-subtle" title={authors}>{authors}</p> : null}

        <ResearchDetailDisclosure
          item={item}
          actions={abstractToggle || fulltextHref || sourceHref ? (
          <>
            {abstractToggle}
            {fulltextHref ? (
              <a
                href={fulltextHref}
                target="_blank"
                rel="noopener noreferrer"
                className={actionVariants({ variant: 'secondary', size: 'md' })}
              >
                <FileText className="size-4" strokeWidth={1.8} aria-hidden="true" />
                원문 확인
                <span className="sr-only">(새 창 열림)</span>
              </a>
            ) : null}
            {sourceHref ? (
              <a
                href={sourceHref}
                target="_blank"
                rel="noopener noreferrer"
                className={actionVariants({ variant: 'ghost', size: 'md' })}
              >
                ScienceON 상세
                <ExternalLink className="size-3.5" strokeWidth={1.8} aria-hidden="true" />
                <span className="sr-only">(새 창 열림)</span>
              </a>
            ) : null}
          </>
          ) : null}
        />
        {renderAbstract ? (
          <div id={abstractId} ref={abstractRef}>
            <div className="mt-3 grid max-w-[75ch] gap-2 text-body leading-relaxed text-subtle">
              {item.keywords ? (
                <div>
                  <p className="text-label text-muted-foreground">키워드</p>
                  <p className="mt-0.5 break-words">{item.keywords}</p>
                </div>
              ) : null}
              {item.abstract ? (
                <div>
                  <p className="text-label text-muted-foreground">초록</p>
                  <p className="mt-0.5 break-words">{item.abstract}</p>
                </div>
              ) : null}
            </div>
          </div>
        ) : null}
      </article>
    </li>
  )
}

function ResearchPager({
  data,
  loading,
  onPage,
}: {
  data: ScienceOnSearchResponse
  loading: boolean
  onPage: (page: number) => void
}) {
  const rawTotalPages = Math.max(1, Math.ceil(data.total_count / data.limit))
  const totalPages = Math.max(1, Math.min(SCIENCEON_MAX_PAGE, rawTotalPages))
  const previousDisabled = data.page <= 1
  const nextDisabled = data.page >= totalPages
  const pageButtonClass = (inactive: boolean) => (
    `orfa-press inline-flex min-h-11 items-center justify-center gap-1.5 rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-4 text-[1.0625rem] font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)] ${inactive ? 'cursor-default text-[var(--orfa-faint)]' : 'text-[var(--orfa-ink-soft)] hover:bg-[var(--orfa-tint)]'}`
  )
  if (data.total_count === 0) return null
  return (
    <nav className="grid justify-items-center gap-1" aria-label="연구자료 검색 페이지 이동">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => {
            if (!loading && !previousDisabled) onPage(data.page - 1)
          }}
          aria-disabled={loading || previousDisabled}
          aria-label="이전 페이지"
          className={pageButtonClass(loading || previousDisabled)}
        >
          <ChevronLeft className="size-4" strokeWidth={1.8} aria-hidden="true" />
          이전
        </button>
        <span
          className="orfa-numeric min-h-11 rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-4 py-2.5 text-[1.0625rem] font-semibold text-[var(--orfa-muted)]"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          {formatCount(data.page)} / {formatCount(totalPages)}
        </span>
        <button
          type="button"
          onClick={() => {
            if (!loading && !nextDisabled) onPage(data.page + 1)
          }}
          aria-disabled={loading || nextDisabled}
          aria-label="다음 페이지"
          className={pageButtonClass(loading || nextDisabled)}
        >
          다음
          <ChevronRight className="size-4" strokeWidth={1.8} aria-hidden="true" />
        </button>
      </div>
      {rawTotalPages > SCIENCEON_MAX_PAGE ? (
        <p className="text-[1.0625rem] text-[var(--orfa-muted)]">검색 결과는 최대 {formatCount(SCIENCEON_MAX_PAGE)}페이지까지 확인할 수 있습니다.</p>
      ) : null}
    </nav>
  )
}

function ResearchUnavailablePageState({
  data,
  loading,
  onPage,
  onRetry,
}: {
  data: ScienceOnSearchResponse
  loading: boolean
  onPage: (page: number) => void
  onRetry: () => void
}) {
  return (
    <div className="grid gap-3">
      <section className="orfa-panel px-5 py-6" role="status">
        <h2 className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">이 페이지의 자료를 표시하지 못했습니다</h2>
        <p className="mt-1 text-[1.125rem] leading-relaxed text-[var(--orfa-text-soft)]">
          다시 불러오거나 다른 페이지를 확인해 주세요.
        </p>
        <button
          type="button"
          onClick={onRetry}
          className="orfa-press mt-3 inline-flex min-h-11 items-center justify-center rounded-[var(--orfa-radius-control)] border border-[var(--orfa-line)] bg-white px-4 text-[1.0625rem] font-medium text-[var(--orfa-ink-soft)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
        >
          이 페이지 다시 불러오기
        </button>
      </section>
      <ResearchPager data={data} loading={loading} onPage={onPage} />
    </div>
  )
}

export default function ResearchPage() {
  const location = useLocation()
  const navigate = useNavigate()
  const initialSearch = useMemo(
    () => (typeof window === 'undefined' ? null : parseScienceOnSearchState(window.location.search)),
    [],
  )
  const [query, setQuery] = useState(initialSearch?.q ?? '')
  const [materialType, setMaterialType] = useState<ScienceOnMaterialType>(initialSearch?.material_type ?? 'article')
  const [field, setField] = useState<ScienceOnSearchField>(initialSearch?.field ?? 'all')
  const [sort, setSort] = useState<ScienceOnSort>(initialSearch?.sort ?? 'relevance')
  const [yearFrom, setYearFrom] = useState(initialSearch?.year_from ? String(initialSearch.year_from) : '')
  const [yearTo, setYearTo] = useState(initialSearch?.year_to ? String(initialSearch.year_to) : '')
  const [yearTouched, setYearTouched] = useState({ from: false, to: false })
  const [queryMissing, setQueryMissing] = useState(false)
  const [request, setRequest] = useState<SearchRequest | null>(initialSearch)
  const [data, setData] = useState<ScienceOnSearchResponse | null>(null)
  const [facetSelection, setFacetSelection] = useState<FacetSelection>(EMPTY_FACET_SELECTION)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<SearchError | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const requestIdRef = useRef(0)

  useEffect(() => {
    document.title = PAGE_TITLE
    return () => {
      document.title = DEFAULT_PAGE_TITLE
    }
  }, [])

  useEffect(() => {
    const restoreSearch = () => {
      requestIdRef.current += 1
      const restored = parseScienceOnSearchState(window.location.search)
      setQuery(restored?.q ?? '')
      setMaterialType(restored?.material_type ?? 'article')
      setField(restored?.field ?? 'all')
      setSort(restored?.sort ?? 'relevance')
      setYearFrom(restored?.year_from ? String(restored.year_from) : '')
      setYearTo(restored?.year_to ? String(restored.year_to) : '')
      setYearTouched({ from: false, to: false })
      setQueryMissing(false)
      setRequest(restored)
      setData(null)
      setError(null)
      setFacetSelection(EMPTY_FACET_SELECTION)
    }
    window.addEventListener('popstate', restoreSearch)
    return () => window.removeEventListener('popstate', restoreSearch)
  }, [])

  useEffect(() => {
    setFacetSelection(EMPTY_FACET_SELECTION)
  }, [data?.material_type, data?.page, data?.query])

  useEffect(() => {
    if (!request) return
    const requestId = requestIdRef.current + 1
    requestIdRef.current = requestId
    const controller = new AbortController()
    setLoading(true)
    setError(null)

    fetchScienceOnSearch({ ...request, limit: PAGE_SIZE }, { signal: controller.signal })
      .then((response) => {
        if (requestIdRef.current !== requestId) return
        if (response.status !== 'ok') {
          setError({
            message: response.message || SCIENCEON_SEARCH_ERROR_MESSAGE,
            retryAfterSeconds: response.retry_after_seconds,
          })
          return
        }
        setData(response)
      })
      .catch((fetchError: unknown) => {
        if (requestIdRef.current !== requestId) return
        if (fetchError instanceof Error && fetchError.name === 'AbortError') return
        setError({ message: SCIENCEON_SEARCH_ERROR_MESSAGE })
      })
      .finally(() => {
        if (requestIdRef.current === requestId) setLoading(false)
      })

    return () => controller.abort()
  }, [request, reloadKey])

  const fieldOptions = materialType === 'article' ? ARTICLE_FIELD_OPTIONS : COMMON_FIELD_OPTIONS
  const sortOptions = materialType === 'article' ? ARTICLE_SORT_OPTIONS : REPORT_SORT_OPTIONS
  // 연도 칸 오류는 칸을 떠나거나 검색을 누른 뒤에만 보인다(타자 도중 '2'에서 틀렸다고 하지 않게) — 틀린 칸만, 문구를 칸에 이어서
  const yearErrors = useMemo(() => yearRangeErrors(yearFrom, yearTo), [yearFrom, yearTo])
  const yearRangeInvalid = Boolean(yearErrors.from || yearErrors.to)
  const shownYearFromError = yearTouched.from ? yearErrors.from : null
  // 뒤집힌 범위는 어느 칸을 떠나도 종료 연도 칸에 알린다
  const shownYearToError = yearTouched.to || (yearErrors.reversed && yearTouched.from) ? yearErrors.to : null
  const advancedRef = useRef<HTMLDetailsElement>(null)
  const activeRequestMatchesDraft = useMemo(() => {
    if (!request) return false
    return (
      request.q === query.trim()
      && request.material_type === materialType
      && request.field === field
      && request.sort === sort
      && request.year_from === (yearValue(yearFrom) ?? undefined)
      && request.year_to === (yearValue(yearTo) ?? undefined)
    )
  }, [field, materialType, query, request, sort, yearFrom, yearTo])

  const writeSearchUrl = (nextRequest: SearchRequest) => {
    const nextPath = scienceOnSearchPath(window.location.pathname, nextRequest)
    if (`${window.location.pathname}${window.location.search}` !== nextPath) {
      navigate(nextPath)
    }
  }

  const clearSearchUrl = () => {
    if (window.location.search) navigate(location.pathname)
  }

  const changeMaterialType = (nextType: ScienceOnMaterialType) => {
    if (nextType === materialType) return
    requestIdRef.current += 1
    setMaterialType(nextType)
    setField('all')
    setSort('relevance')
    setRequest(null)
    setData(null)
    setError(null)
    setFacetSelection(EMPTY_FACET_SELECTION)
    clearSearchUrl()
  }

  const submitSearch = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const nextQuery = query.trim()
    const nextYearFrom = yearValue(yearFrom)
    const nextYearTo = yearValue(yearTo)
    // 검색 단추는 늘 눌린다 — 빈 검색어·틀린 연도는 누른 뒤 알려 주고 그 칸으로 초점을 옮긴다
    if (!nextQuery) {
      setQueryMissing(true)
      document.getElementById('scienceon-query')?.focus()
      return
    }
    if (yearRangeInvalid) {
      setYearTouched({ from: true, to: true })
      if (advancedRef.current) advancedRef.current.open = true
      document.getElementById(yearErrors.from ? 'scienceon-year-from' : 'scienceon-year-to')?.focus()
      return
    }
    if (loading && activeRequestMatchesDraft) return
    const nextRequest: SearchRequest = {
      q: nextQuery,
      material_type: materialType,
      field,
      sort,
      year_from: nextYearFrom ?? undefined,
      year_to: nextYearTo ?? undefined,
      page: 1,
    }
    requestIdRef.current += 1
    setData(null)
    setError(null)
    setFacetSelection(EMPTY_FACET_SELECTION)
    setRequest(nextRequest)
    writeSearchUrl(nextRequest)
  }

  const retry = () => setReloadKey((value) => value + 1)
  const setPage = (page: number) => {
    if (!request || loading) return
    requestIdRef.current += 1
    const nextRequest = { ...request, page: Math.min(SCIENCEON_MAX_PAGE, Math.max(1, page)) }
    setError(null)
    setFacetSelection(EMPTY_FACET_SELECTION)
    setRequest(nextRequest)
    writeSearchUrl(nextRequest)
  }

  const visibleItems = useMemo(() => {
    if (!data) return []
    return data.items.filter((item) => {
      if (facetSelection.documentType && item.document_type !== facetSelection.documentType) return false
      if (facetSelection.publishedYear && item.published_year !== facetSelection.publishedYear) return false
      if (facetSelection.source && item.journal !== facetSelection.source && item.publisher !== facetSelection.source) return false
      return true
    })
  }, [data, facetSelection])

  const statusText = useMemo(() => {
    if (loading) return `${materialType === 'report' ? '연구보고서' : '논문'} 자료를 찾는 중입니다…`
    if (error || !data) return ''
    return `총 ${formatCount(data.total_count)}건`
  }, [data, error, loading, materialType])

  return (
    <PageFrame title="논문·연구자료">
        <div className="orfa-page-body">
          <search aria-label="논문·연구자료 검색" className="block">
          <form onSubmit={submitSearch} noValidate>
            <div data-ui="page-toolbar" className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="orfa-research-panel-head flex flex-col gap-2">
              <div role="group" aria-label="자료 종류" className="inline-flex w-fit rounded-lg bg-muted p-0.5">
                <button type="button" aria-pressed={materialType === 'article'} onClick={() => changeMaterialType('article')} className={`h-8 rounded-md px-3 text-label transition-[background-color,color] duration-150 max-md:h-11 ${materialType === 'article' ? 'bg-card text-primary font-semibold shadow-[inset_0_0_0_1.5px_var(--orfa-brand)]' : 'text-muted-foreground hover:text-foreground'}`}><span>논문</span></button>
                <button type="button" aria-pressed={materialType === 'report'} onClick={() => changeMaterialType('report')} className={`h-8 rounded-md px-3 text-label transition-[background-color,color] duration-150 max-md:h-11 ${materialType === 'report' ? 'bg-card text-primary font-semibold shadow-[inset_0_0_0_1.5px_var(--orfa-brand)]' : 'text-muted-foreground hover:text-foreground'}`}><span>연구보고서</span></button>
              </div>
            </div>
            <div className="orfa-research-search-row grid gap-2 lg:w-full lg:max-w-xl">
              <div className="relative min-w-0 flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[var(--orfa-faint)]"
                  strokeWidth={1.8}
                  aria-hidden="true"
                />
                <label className="sr-only" htmlFor="scienceon-query">검색어</label>
                <input
                  id="scienceon-query"
                  value={query}
                  maxLength={SCIENCEON_QUERY_MAX_LENGTH}
                  onChange={(event) => {
                    setQuery(event.target.value)
                    if (event.target.value.trim()) setQueryMissing(false)
                  }}
                  placeholder="검색어 입력"
                  aria-invalid={queryMissing || undefined}
                  aria-describedby={queryMissing ? 'scienceon-query-error' : undefined}
                  className={`orfa-control w-full px-4 pl-10 placeholder:text-[var(--orfa-placeholder)] ${queryMissing ? 'border-danger!' : ''}`}
                />
              </div>
              <button
                type="submit"
                aria-disabled={(loading && activeRequestMatchesDraft) || undefined}
                // 누를 수는 있지만(누르면 빈칸 안내) 검색어가 비면 예전처럼 흐린 단추로 보인다(Modern Web Guidance forms: 제출 단추를 끄지 않기)
                data-empty={!query.trim() || undefined}
                className="orfa-press inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-[var(--orfa-radius-control)] bg-[var(--orfa-brand)] px-5 text-[1.0625rem] font-medium text-white hover:bg-[var(--orfa-brand-deep)] disabled:bg-[var(--orfa-tint)] disabled:text-[var(--orfa-faint)] data-[empty]:bg-[var(--orfa-tint)] data-[empty]:text-[var(--orfa-faint)] data-[empty]:hover:bg-[var(--orfa-tint)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
              >
                <Search className="size-4" strokeWidth={1.8} aria-hidden="true" />
                {loading && activeRequestMatchesDraft ? '검색 중' : '검색'}
              </button>
            </div>
            </div>
            {queryMissing ? <p id="scienceon-query-error" className="mt-2 text-label text-danger">검색어를 입력해 주세요.</p> : null}
            {/* 상세 검색은 접어서 시작(첫 결과가 화면 위쪽에 오게) — 바꾼 값이 있으면 펼친 채 */}
            <details ref={advancedRef} className="group mt-3" open={field !== 'all' || sort !== 'relevance' || Boolean(yearFrom || yearTo) || undefined}>
              <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-md text-label text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <SlidersHorizontal className="size-4" strokeWidth={1.8} aria-hidden="true" />
                상세 검색
                <ChevronRight aria-hidden="true" className="size-4 transition-[rotate] duration-150 group-open:rotate-90" />
              </summary>
              <div className="orfa-research-filters mt-2 grid gap-3">
                <label className="grid gap-1.5 text-label text-muted-foreground" htmlFor="scienceon-field">
                  검색 범위
                  <select
                    id="scienceon-field"
                    value={field}
                    onChange={(event) => setField(event.target.value as ScienceOnSearchField)}
                    className="orfa-control w-full min-w-0 max-w-full cursor-pointer bg-background px-3 text-body font-normal text-foreground"
                  >
                    {fieldOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
                <div className="grid content-start gap-1.5">
                  <label className="grid gap-1.5 text-label text-muted-foreground" htmlFor="scienceon-year-from">
                    시작 연도
                    <input
                      id="scienceon-year-from"
                      inputMode="numeric"
                      value={yearFrom}
                      onChange={(event) => setYearFrom(event.target.value.replace(/\D/g, '').slice(0, 4))}
                      onBlur={() => { if (yearFrom) setYearTouched((t) => ({ ...t, from: true })) }}
                      placeholder="예: 2020"
                      aria-invalid={shownYearFromError ? true : undefined}
                      aria-describedby={shownYearFromError ? 'scienceon-year-from-error' : undefined}
                      className={`orfa-control w-full bg-background px-3 text-body font-normal text-foreground placeholder:text-[var(--orfa-placeholder)] ${shownYearFromError ? 'border-danger!' : ''}`}
                    />
                  </label>
                  {shownYearFromError ? <p id="scienceon-year-from-error" className="text-label text-danger">{shownYearFromError}</p> : null}
                </div>
                <div className="grid content-start gap-1.5">
                  <label className="grid gap-1.5 text-label text-muted-foreground" htmlFor="scienceon-year-to">
                    종료 연도
                    <input
                      id="scienceon-year-to"
                      inputMode="numeric"
                      value={yearTo}
                      onChange={(event) => setYearTo(event.target.value.replace(/\D/g, '').slice(0, 4))}
                      onBlur={() => { if (yearTo) setYearTouched((t) => ({ ...t, to: true })) }}
                      placeholder="예: 2026"
                      aria-invalid={shownYearToError ? true : undefined}
                      aria-describedby={shownYearToError ? 'scienceon-year-to-error' : undefined}
                      className={`orfa-control w-full bg-background px-3 text-body font-normal text-foreground placeholder:text-[var(--orfa-placeholder)] ${shownYearToError ? 'border-danger!' : ''}`}
                    />
                  </label>
                  {shownYearToError ? <p id="scienceon-year-to-error" className="text-label text-danger">{shownYearToError}</p> : null}
                </div>
                <label className="grid gap-1.5 text-label text-muted-foreground" htmlFor="scienceon-sort">
                  정렬
                  <select
                    id="scienceon-sort"
                    value={sort}
                    onChange={(event) => setSort(event.target.value as ScienceOnSort)}
                    className="orfa-control w-full min-w-0 max-w-full cursor-pointer bg-background px-3 text-body font-normal text-foreground"
                  >
                    {sortOptions.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </label>
              </div>
            </details>
            <p className="mt-3 min-h-5 text-label text-muted-foreground" role="status" aria-live="polite">
              {statusText}
            </p>
          </form>
          </search>

          {!request ? <InitialResearchState /> : null}
          {request && error ? <ResearchErrorState error={error} onRetry={retry} /> : null}
          {request && loading && !data ? <ResearchSkeletonList /> : null}
          {request && data && data.items.length === 0 && data.total_count === 0 ? <ResearchEmptyState /> : null}
          {request && data && data.items.length === 0 && data.total_count > 0 ? (
            <ResearchUnavailablePageState data={data} loading={loading} onPage={setPage} onRetry={retry} />
          ) : null}
          {request && data && data.items.length > 0 ? (
            <div className="grid gap-3" aria-busy={loading}>
              <ResearchFacets
                data={data}
                selection={facetSelection}
                visibleCount={visibleItems.length}
                onChange={setFacetSelection}
              />
              {visibleItems.length ? (
                <ul className={`min-w-0 divide-y divide-border rounded-xl border border-border bg-card transition-opacity ${loading ? 'opacity-60' : 'opacity-100'}`} aria-label="논문·연구자료 검색 결과">
                  {visibleItems.map((item, index) => (
                    <ResearchResultCard key={item.detail_url || `${item.title}-${item.published_year}-${index}`} item={item} />
                  ))}
                </ul>
              ) : (
                <section className="orfa-panel px-5 py-5" role="status">
                  <h2 className="text-subheading text-foreground">선택한 조건에 맞는 자료가 없습니다</h2>
                  <button
                    type="button"
                    onClick={() => setFacetSelection(EMPTY_FACET_SELECTION)}
                    className="orfa-press mt-2 min-h-10 text-[1.0625rem] font-medium text-[var(--orfa-brand-deep)] underline underline-offset-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--orfa-brand)]"
                  >
                    현재 페이지 전체 보기
                  </button>
                </section>
              )}
              <ResearchPager data={data} loading={loading} onPage={setPage} />
            </div>
          ) : null}
        </div>
        <SourceNote>{SCIENCEON_SOURCE_LABEL} 학술정보</SourceNote>
    </PageFrame>
  )
}
