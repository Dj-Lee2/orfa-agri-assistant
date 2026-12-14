import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useHorizontalScrollEdges } from '@/lib/use-scroll-edges'
import { scrollFadeStyle } from '@/lib/scroll-fade'
import { useIsMobile } from '@/lib/use-mobile-breakpoint'
import { cn } from '@/lib/utils'
import { fetchMaterialsCatalog, type MaterialKind, type MaterialUsage, type OrganicMaterialItem } from '../../api/dashboard'
import { MATERIAL_KIND_LABELS, MATERIAL_KINDS_BY_USAGE, materialValidityText, withCount } from '../../lib/materials-display'
import { MaterialDetailDialog } from './materials/MaterialDetailDialog'
import { Action, EmptyState, ErrorState, LoadingState, PageFrame, FilterPills, PageToolbar, ResultMeta, SearchField, SourceNote, StatusBadge } from '../system'

const PAGE_SIZE = 30

const USAGE_LABELS: Record<UsageFilter, string> = {
  all: '전체',
  soil: '토양개량·작물생육용',
  pest: '병해충 관리용',
}

type UsageFilter = MaterialUsage | 'all'
type KindFilter = MaterialKind | 'all'

// 휴대폰에서 단추 줄이 화면보다 길면 옆으로 민다 — 고른 단추가 가려지지 않게 그 자리로 옮긴다. 더 밀 수 있는 쪽 끝은 흐리게(merged #77).
function ScrollRow({ children, active, className }: { children: ReactNode; active: string; className?: string }) {
  const { ref, canScrollLeft, canScrollRight } = useHorizontalScrollEdges<HTMLDivElement>()
  useEffect(() => {
    const row = ref.current
    const button = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!row || !button || row.scrollWidth <= row.clientWidth) return
    const left = button.offsetLeft - row.offsetLeft
    if (left < row.scrollLeft || left + button.offsetWidth > row.scrollLeft + row.clientWidth) {
      row.scrollLeft = Math.max(0, left - 32) // 흐린 끝(2rem) 밖에 보이게
    }
  }, [active, ref])
  // 스크롤 막대는 숨긴다 — 더 밀 수 있는 쪽은 끝 흐림이 알려 준다(막대가 알약 밑줄처럼 보였다, 2026-11)
  return (
    <div ref={ref} className={cn('min-w-0 max-w-full scroll-px-8 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden', className)} style={scrollFadeStyle(canScrollLeft, canScrollRight)}>
      {children}
    </div>
  )
}

function MaterialRow({ item, onOpen }: { item: OrganicMaterialItem; onOpen: (item: OrganicMaterialItem) => void }) {
  const price = item.price.trim()
  return (
    // 줄 전체를 누를 수 있지만 단추 이름은 상표명만(펼친 단추 패턴 — 단추 ::after가 줄을 덮는다).
    // 예전엔 줄 전체가 단추라 화면 읽기 프로그램이 86자 넘는 이름을 읽었다.
    <li className="relative grid w-full gap-x-6 gap-y-1 px-4 py-3.5 text-left transition-colors hover:bg-muted/60 has-[button:focus-visible]:bg-muted/60 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring sm:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <button
              type="button"
              onClick={() => onOpen(item)}
              className="text-left font-semibold text-foreground after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
            >
              {/* 키보드 초점은 줄(li) 전체에 남색 외곽선 + 옅은 바탕 */}
              <span className="font-semibold">{item.brand_name || '(상표명 없음)'}</span>
            </button>
            {item.withdrawn ? <StatusBadge tone="caution">공시 해제</StatusBadge> : item.is_valid ? null : <StatusBadge tone="neutral">기간 만료</StatusBadge>}
          </p>
          <p className="mt-0.5 text-label text-muted-foreground">
            {[item.material_kind_label, item.material_type, item.producer || '업체 미상'].filter(Boolean).join(' · ')}
          </p>
          {item.ingredients_summary ? (
            <p className="mt-0.5 truncate text-label text-muted-foreground">주성분 {item.ingredients_summary}</p>
          ) : null}
        </div>
        <div className="text-label text-muted-foreground sm:text-right">
          {price ? <p className="font-medium text-foreground tabular-nums">{price}</p> : null}
          <p className="tabular-nums">{item.disclosure_no} · {materialValidityText(item)}</p>
        </div>
    </li>
  )
}

const COUNTS_CACHE_KEY = 'orfa.materials.counts'

function readCachedCounts(): { usage?: { soil: number; pest: number }; kind?: Record<MaterialKind, number> } | null {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(COUNTS_CACHE_KEY) || 'null')
    return parsed && typeof parsed === 'object' ? parsed as { usage?: { soil: number; pest: number }; kind?: Record<MaterialKind, number> } : null
  } catch {
    return null
  }
}

function writeCachedCounts(usage?: { soil: number; pest: number }, kind?: Record<MaterialKind, number>) {
  if (!usage || !kind) return
  try { window.localStorage.setItem(COUNTS_CACHE_KEY, JSON.stringify({ usage, kind })) } catch { /* 저장 못 하면 다음에도 늦게 붙을 뿐 */ }
}

export default function MaterialsPage() {
  const isMobile = useIsMobile()
  const [query, setQuery] = useState('')
  const [validOnly, setValidOnly] = useState(true)
  const [usage, setUsage] = useState<UsageFilter>('all')
  const [kind, setKind] = useState<KindFilter>('all')
  const [items, setItems] = useState<OrganicMaterialItem[]>([])
  const [matched, setMatched] = useState(0)
  const [dataDate, setDataDate] = useState('')
  // 첫 화면(검색어 없음·유효 공시만)의 건수는 지난번 값을 먼저 보인다 — 새로고침마다 알약에 건수가 늦게 붙어
  // 알약이 옆으로 밀렸다(2026-11 강력 새로고침 전수 조사). 받은 값으로 곧 바뀐다.
  const [usageCounts, setUsageCounts] = useState<{ soil: number; pest: number } | undefined>(() => readCachedCounts()?.usage)
  const [kindCounts, setKindCounts] = useState<Record<MaterialKind, number> | undefined>(() => readCachedCounts()?.kind)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [failed, setFailed] = useState(false)
  const requestSeq = useRef(0)
  const firstRequest = useRef(true)
  const [opened, setOpened] = useState<OrganicMaterialItem | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const openItem = (item: OrganicMaterialItem) => { setOpened(item); setDialogOpen(true) }

  useEffect(() => {
    const previousTitle = document.title
    document.title = '유기농업자재 조회 · ORFA'
    return () => { document.title = previousTitle }
  }, [])

  useEffect(() => {
    const seq = ++requestSeq.current
    setLoading(true)
    // 입력 중 연속 요청만 0.25초 모은다 — 처음 열 때는 바로 받는다
    const delay = firstRequest.current ? 0 : 250
    firstRequest.current = false
    const timer = window.setTimeout(() => {
      fetchMaterialsCatalog({ q: query, validOnly, usage, kind: kind === 'all' ? '' : kind, offset: 0, limit: PAGE_SIZE })
        .then((data) => {
          if (seq !== requestSeq.current) return
          setFailed(data.status === 'error' || data.status === 'snapshot_unavailable')
          setItems(data.items)
          setMatched(data.matched)
          setDataDate(data.data_date)
          setUsageCounts(data.usage_counts)
          setKindCounts(data.kind_counts)
          setHasMore(data.has_more)
          if (!query && validOnly && usage === 'all' && kind === 'all') writeCachedCounts(data.usage_counts, data.kind_counts)
        })
        .finally(() => { if (seq === requestSeq.current) setLoading(false) })
    }, delay)
    return () => window.clearTimeout(timer)
  }, [query, validOnly, usage, kind])

  const loadMore = () => {
    const seq = requestSeq.current
    setLoadingMore(true)
    fetchMaterialsCatalog({ q: query, validOnly, usage, kind: kind === 'all' ? '' : kind, offset: items.length, limit: PAGE_SIZE })
      .then((data) => {
        if (seq !== requestSeq.current) return
        setItems((current) => [...current, ...data.items])
        setHasMore(data.has_more)
      })
      .finally(() => { if (seq === requestSeq.current) setLoadingMore(false) })
  }

  const usageCount = (key: UsageFilter) => (
    usageCounts ? (key === 'all' ? usageCounts.soil + usageCounts.pest : usageCounts[key]) : undefined
  )
  const validOnlyCheck = (
    <label className="inline-flex min-h-9 shrink-0 cursor-pointer select-none items-center gap-2 whitespace-nowrap text-label text-subtle max-md:min-h-11">
      <input type="checkbox" checked={validOnly} onChange={(event) => setValidOnly(event.target.checked)} className="orfa-check" />
      유효 공시만
    </label>
  )
  const search = <SearchField value={query} onChange={setQuery} placeholder="상표명, 주성분, 작물·병해충, 업체, 공시번호" label="유기농업자재 검색어" />

  return (
    <PageFrame title="유기농업자재">
        <PageToolbar start={<div className="w-full sm:w-[28rem]">{search}</div>}>
          <div className="flex w-full min-w-0 flex-col gap-2">
            {/* 용도 알약 줄 + 오른쪽 끝 '유효 공시만'(DESIGN: 둘째 줄에 필터 알약·체크) */}
            <div className="flex min-w-0 items-center gap-3">
              <ScrollRow active={usage} className="flex-1">
                <FilterPills
                  label="자재 용도"
                  className="w-max flex-nowrap"
                  value={usage}
                  onChange={(next: UsageFilter) => { setUsage(next); setKind('all') }}
                  options={(['all', 'soil', 'pest'] as UsageFilter[]).map((key) => ({ value: key, label: withCount(USAGE_LABELS[key], usageCount(key)) }))}
                />
              </ScrollRow>
              {/* PC: 알약 줄 오른쪽 끝. 휴대폰은 알약 줄이 좁아지지 않게 건수 줄 옆으로(아래 ResultMeta control) */}
              <div className="max-md:hidden">{validOnlyCheck}</div>
            </div>
            {usage === 'all' ? null : (
              <div className="flex min-w-0 items-center gap-2">
                {/* 세부 구분 — 위 줄의 하위임을 이름표로 */}
                <span aria-hidden="true" className="shrink-0 text-label text-muted-foreground">세부</span>
                <ScrollRow active={kind} className="flex-1">
                  <FilterPills
                    label="자재 세부 구분"
                    className="w-max flex-nowrap"
                    value={kind}
                    onChange={setKind}
                    options={[
                      { value: 'all' as KindFilter, label: '전체' },
                      ...MATERIAL_KINDS_BY_USAGE[usage].map((key) => ({ value: key as KindFilter, label: withCount(MATERIAL_KIND_LABELS[key], kindCounts?.[key]) })),
                    ]}
                  />
                </ScrollRow>
              </div>
            )}
          </div>
        </PageToolbar>

        {failed ? null : <ResultMeta count={matched} loading={loading} aside={dataDate ? `${dataDate} 기준` : undefined} control={isMobile ? validOnlyCheck : undefined} />}

        {loading ? (
          <LoadingState label="공시 자재를 불러오는 중" lines={6} />
        ) : failed ? (
          <ErrorState className="mt-5" title="자재 목록을 불러오지 못했습니다">잠시 뒤 새로고침해 주세요.</ErrorState>
        ) : items.length === 0 ? (
          <EmptyState title="검색 결과가 없습니다">검색어를 줄여 보거나, 만료된 공시까지 보려면 ‘유효 공시만’을 끄세요.</EmptyState>
        ) : (
          <>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {items.map((item) => <MaterialRow key={item.disclosure_id || `${item.disclosure_no}-${item.brand_name}`} item={item} onOpen={openItem} />)}
            </ul>
            {hasMore ? (
              <div className="mt-3 flex justify-center">
                <Action variant="secondary" onClick={loadMore} disabled={loadingMore}>
                  {loadingMore ? '불러오는 중…' : `더 보기 (${items.length.toLocaleString('ko-KR')}/${matched.toLocaleString('ko-KR')})`}
                </Action>
              </div>
            ) : null}
          </>
        )}

        <MaterialDetailDialog item={opened} open={dialogOpen} onOpenChange={setDialogOpen} />

        <SourceNote>
          국립농산물품질관리원 유기농업자재 공시(목록 농식품공공데이터포털 · 주성분·사용 방법은 공시현황 조회) · 자재를 누르면 상세가 열립니다. 사기 전에 제품 라벨의 공시번호와 유효기간을 확인하세요. 가격은 업체가 공시에 적은 경우에만 보입니다.
        </SourceNote>
    </PageFrame>
  )
}
