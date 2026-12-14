// 토양 검정 — 오른쪽 '내 농장'에서 고른 농장의 리를 불러와, 내 필지(지번)를 찾고 측정값·단위·적정 범위를 본다.
// 넓으면 [필지 목록 | 고른 필지], 좁으면 목록 → 상세 두 단계(본문 폭으로 고름). 지역 평균·ORFA 점수·이력은 필지 상세에서 펼친다.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { Check, MapPin, Plus, Sprout } from 'lucide-react'
import { fetchSoilScore } from '@/api/dashboard'
import type { SoilItem, SoilScoreSummary } from '@/types/dashboard'
import type { FarmSoilRegion } from '@/lib/farm-store'
import { parcelKey, parcelsFrom, type SoilParcel } from '@/lib/soil-parcels'
import { SOIL_OPTIMAL_RANGE_SOURCE } from '@/lib/soil-field-display'
import { Action, EmptyState, ErrorState } from '@/components/system'
import { FarmRail, FarmRailLayout, RegionSearch, Skeleton } from '@/components/farm/FarmRail'
import { useElementWidth, useFarmRail, useFarms, type Farm } from '@/components/farm/use-farms'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { cn } from '@/lib/utils'
import { FarmLots, ParcelDetail, ParcelList } from './soil/SoilParts'

type SoilState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string; retry: () => void }
  | { status: 'empty' }
  | { status: 'ok'; parcels: SoilParcel[]; summary: SoilScoreSummary | null }

/** 좁은 화면 상세 단계는 방문 기록에 남긴다 — 휴대폰 뒤로 가기가 /soil을 떠나지 않고 목록으로 돌아오게 */
type SoilNavState = { addParcel?: boolean; soilLot?: { region: string; key: string } } | null

/** 페이지를 실제로 굴리는 상자(없으면 문서) — 목록 스크롤 자리를 기억했다 되돌린다 */
function scrollParent(el: Element | null): Element {
  for (let node = el?.parentElement ?? null; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if ((overflowY === 'auto' || overflowY === 'scroll') && node.scrollHeight > node.clientHeight) return node
  }
  return document.scrollingElement ?? document.documentElement
}

function useSoil(region: FarmSoilRegion | null): SoilState {
  const [reload, setReload] = useState(0)
  const [state, setState] = useState<{ code: string; reload: number; items: SoilItem[]; summary: SoilScoreSummary | null; error: string | null } | null>(null)
  useEffect(() => {
    if (!region) return
    let cancelled = false
    fetchSoilScore(region.code, { fetchAll: true })
      .then((data) => {
        if (cancelled) return
        if (data.status === 'error') setState({ code: region.code, reload, items: [], summary: null, error: data.message || '토양검정 결과를 불러오지 못했습니다. 잠시 뒤 다시 조회해 주세요.' })
        else setState({ code: region.code, reload, items: data.items ?? [], summary: data.summary ?? null, error: null })
      })
      .catch(() => { if (!cancelled) setState({ code: region.code, reload, items: [], summary: null, error: '네트워크 상태를 확인한 뒤 다시 조회해 주세요.' }) })
    return () => { cancelled = true }
  }, [region?.code, reload]) // eslint-disable-line react-hooks/exhaustive-deps
  const parcels = useMemo(() => (state && region ? parcelsFrom(state.items, region.label) : []), [state, region])
  if (!region) return { status: 'idle' }
  if (!state || state.code !== region.code || state.reload !== reload) return { status: 'loading' }
  if (state.error) return { status: 'error', message: state.error, retry: () => setReload((n) => n + 1) }
  if (!parcels.length) return { status: 'empty' }
  return { status: 'ok', parcels, summary: state.summary }
}

export function SoilPanel() {
  const farms = useFarms()
  const rail = useFarmRail()
  const [other, setOther] = useState<FarmSoilRegion | null>(null)
  const location = useLocation()
  const navigate = useNavigate()
  const navState = location.state as SoilNavState
  // 사이드바 바닥 '필지 등록'으로 오면 리 찾기 칸을 바로 연다(농장이 없으면 첫 화면 찾기 칸이 이미 열려 있다)
  const addParcel = Boolean(navState?.addParcel)
  const [searching, setSearching] = useState(addParcel)
  const [query, setQuery] = useState('')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [pendingLot, setPendingLot] = useState<string | null>(null)
  const [pane, setPane] = useState<'list' | 'detail'>('list')
  // 처음 리를 골라 내 농장이 생겼다는 것을 한 번 알린다(말없이 농장이 생기지 않게)
  const [added, setAdded] = useState('')
  const active = farms.active
  const region = other ?? active?.soil ?? null
  const current = other ? farms.findBySoil(other.code) : active
  const result = useSoil(region)
  const ok = result.status === 'ok' ? result : null
  const [bodyRef, bodyWidth] = useElementWidth<HTMLDivElement>()
  const split = bodyWidth >= 760
  const docked = rail.open && rail.docked

  useEffect(() => { setOther(null); setQuery('') }, [active?.id])
  useEffect(() => { if (addParcel) setSearching(true) }, [addParcel, location.key])
  // 리를 새로 불러오면: 넓은 화면은 농장의 첫 필지를 열어 두고, 좁은 화면은 목록부터
  useEffect(() => {
    if (!ok) return
    const lot = split ? current?.lots[0] : undefined
    const hit = lot ? ok.parcels.find((p) => p.lot === lot) : null
    setSelectedKey(hit ? parcelKey(hit) : null)
    setPane('list')
  }, [region?.code, ok?.parcels.length]) // eslint-disable-line react-hooks/exhaustive-deps
  // 좁은 화면: 상세 단계는 방문 기록(location.state.soilLot)을 따른다 — 뒤로 가기면 목록, 앞으로 가기·새로고침이면 다시 상세
  const historyLot = navState?.soilLot && navState.soilLot.region === region?.code ? navState.soilLot.key : null
  useEffect(() => {
    if (split || !ok) return
    if (historyLot) {
      if (ok.parcels.some((p) => parcelKey(p) === historyLot)) { setSelectedKey(historyLot); setPane('detail') }
    } else setPane('list')
  }, [historyLot, split, region?.code, ok?.parcels.length]) // eslint-disable-line react-hooks/exhaustive-deps
  const paneRef = useRef<HTMLDivElement>(null)
  const listScroll = useRef(0)
  const openDetail = (key: string) => {
    setSelectedKey(key)
    if (split || !region) { setPane('detail'); return }
    listScroll.current = scrollParent(paneRef.current).scrollTop
    if (historyLot === key) { setPane('detail'); return }
    // 같은 주소에 상태만 얹어 한 단계 쌓는다(상세에서 다른 필지로 바로 갈 때는 바꿔 끼운다)
    navigate(`${location.pathname}${location.search}`, { state: { soilLot: { region: region.code, key } }, replace: Boolean(historyLot) })
  }
  // 사이드바에서 필지를 눌러 왔으면 그 필지를 상세로(위 효과 다음에 돌아 이긴다). 자료가 오기 전이면 기다린다.
  useEffect(() => {
    if (!ok || !pendingLot) return
    const hit = ok.parcels.find((p) => p.lot === pendingLot)
    if (hit) openDetail(parcelKey(hit))
    setPendingLot(null)
  }, [pendingLot, region?.code, ok?.parcels.length]) // eslint-disable-line react-hooks/exhaustive-deps

  const selected = ok?.parcels.find((p) => parcelKey(p) === selectedKey) ?? null
  const select = (p: SoilParcel) => openDetail(parcelKey(p))
  // '필지 목록' 단추 — 쌓아 둔 기록이 있으면 뒤로 가기와 같게(기록이 한 칸씩 맞는다)
  const backToList = () => { if (historyLot) navigate(-1); else setPane('list') }

  // 좁은 화면에서 단계가 바뀌면 초점을 옮긴다: 상세 → '필지 목록' 단추, 목록 → 열었던 필지(스크롤 자리도 되돌림)
  const narrowDetail = !split && pane === 'detail' && Boolean(selected)
  const wasNarrowDetail = useRef(narrowDetail)
  useEffect(() => {
    if (wasNarrowDetail.current === narrowDetail) return
    wasNarrowDetail.current = narrowDetail
    const root = paneRef.current
    if (!root || split) return
    if (narrowDetail) {
      const back = root.querySelector<HTMLElement>('[data-soil-back]')
      back?.focus({ preventScroll: true })
      back?.scrollIntoView?.({ block: 'nearest' })
    } else if (selectedKey) {
      scrollParent(root).scrollTop = listScroll.current
      root.querySelector<HTMLElement>(`[data-parcel-key="${CSS.escape(selectedKey)}"]`)?.focus({ preventScroll: true })
    }
  }, [narrowDetail]) // eslint-disable-line react-hooks/exhaustive-deps
  const pickFarm = (farm: Farm) => { farms.setActive(farm.id); setOther(null); setQuery(''); rail.closeIfSheet() }
  const pickLot = (farm: Farm, lot: string) => { farms.setActive(farm.id); setOther(null); setQuery(''); setPendingLot(lot); rail.closeIfSheet() }

  const inFarm = Boolean(selected && current?.lots.includes(selected.lot))
  const lotAction = selected && region ? (
    inFarm ? (
      <Action className="max-md:h-11" variant="ghost" aria-pressed="true" onClick={() => current && farms.toggleLot(current.id, selected.lot)} title="누르면 내 농장에서 뺍니다"><Check aria-hidden="true" />내 농장 필지</Action>
    ) : (
      <Action className="max-md:h-11" variant="secondary" onClick={() => (current ? farms.toggleLot(current.id, selected.lot) : farms.add({ soil: region, lot: selected.lot }))}>
        <Plus aria-hidden="true" />{current ? '내 농장 필지로 저장' : '내 농장에 저장'}
      </Action>
    )
  ) : null

  const head = region ? (
    <div className="-mx-2 flex min-h-11 items-center gap-1">
      <button type="button" onClick={() => rail.setOpen(true)} disabled={docked} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-left enabled:hover:bg-muted">
        <Sprout aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0">
          <span className="block truncate text-subheading text-foreground">{current ? current.name : `${region.label.split(' ').at(-1)} · 내 농장 밖`}</span>
          <span className="block truncate text-label font-normal text-muted-foreground">{region.label.split(' ').slice(1).join(' ')}</span>
        </span>
      </button>
      <button type="button" onClick={() => setSearching(true)} className="h-10 shrink-0 rounded-md px-2 text-label text-muted-foreground hover:bg-muted hover:text-foreground max-md:h-11">다른 리</button>
    </div>
  ) : null

  let body: ReactNode
  if (!region) {
    body = (
      <section aria-labelledby="soil-first" className="max-w-xl pt-4">
        <h2 id="soil-first" className="text-title text-foreground">내 농장을 추가하세요</h2>
        <p className="mt-2 text-body text-muted-foreground">필지가 있는 리를 추가하고, 필지를 열어 ‘내 농장에 저장’을 누르면 다음부터 지번을 다시 넣지 않아도 됩니다.</p>
        <RegionSearch<FarmSoilRegion> kind="soil" size="lg" autoFocus className="mt-6" id="soil-region-search" placeholder="농장이 있는 리 (예: 봉황면 철천리)" onPick={(r) => { farms.add({ soil: r }); setAdded(r.label.split(' ').slice(-2).join(' ')) }} />
      </section>
    )
  } else if (!ok) {
    body = (
      <>
        {head}
        {result.status === 'loading' ? (
          <div role="status" aria-label="토양검정 자료를 불러오는 중" className="orfa-late-show mt-6 space-y-3">
            <Skeleton className="h-11 w-full max-w-sm" />
            {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10 w-full" />)}
            <p className="text-label text-muted-foreground">이 리의 검정 기록을 모두 불러오는 중입니다(보통 1~3초)</p>
          </div>
        ) : null}
        {result.status === 'error' ? (
          <ErrorState className="mt-6" title="토양검정 자료를 불러오지 못했습니다" action={<Action className="max-md:h-11" variant="primary" onClick={result.retry}>다시 불러오기</Action>}>{result.message}</ErrorState>
        ) : null}
        {result.status === 'empty' ? (
          <EmptyState className="mt-6" title="이 지역에는 토양검정 자료가 없습니다" action={<Action className="max-md:h-11" onClick={() => setSearching(true)}>다른 리 찾기</Action>}>
            {region.label} — 토양검정 자료는 리(또는 리가 없는 동) 단위로만 나옵니다. 필지가 속한 리 이름으로 다시 찾아 보세요.
          </EmptyState>
        ) : null}
      </>
    )
  } else {
    const showList = split || pane === 'list' || !selected
    const showDetail = split || (pane === 'detail' && Boolean(selected))
    body = (
      <div ref={paneRef} className={cn('grid gap-x-8', split && 'grid-cols-[264px_minmax(0,1fr)]')}>
        {showList ? (
          <div className={cn(split && 'sticky top-4 self-start')}>
            <ParcelList parcels={ok.parcels} query={query} setQuery={setQuery} selected={selectedKey} onSelect={select} head={head} pinned={current?.lots ?? []} split={split} />
          </div>
        ) : null}
        {showDetail ? (
          <div className={cn('min-w-0', split && 'border-l border-border pl-8')}>
            {selected ? <ParcelDetail parcel={selected} summary={ok.summary} regionLabel={region.label} action={lotAction} onBack={!split ? backToList : undefined} /> : (
              <div className="flex min-h-80 flex-col justify-center gap-2">
                <p className="text-heading text-foreground">왼쪽에서 필지를 고르세요</p>
                <p className="text-body text-muted-foreground">지번을 넣으면 목록이 줄어듭니다. 필지를 열고 ‘내 농장 필지로 저장’을 누르면 목록 맨 위와 오른쪽 ‘내 농장’에 남습니다.</p>
              </div>
            )}
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <FarmRailLayout
      api={rail}
      empty={farms.farms.length === 0}
      rail={(
        <FarmRail farms={farms} page="soil" currentId={current?.id ?? null} onPick={pickFarm} onClose={() => rail.setOpen(false)}
          extra={(farm, isCurrent) => (
            <FarmLots lots={farm.lots} parcels={isCurrent && ok ? ok.parcels : null} current={isCurrent}
              hint={farm.soil ? undefined : farm.resolved ? '토양검정 지역을 찾지 못했습니다' : '토양 지역 찾는 중…'}
              onPickLot={(lot) => pickLot(farm, lot)} />
          )} />
      )}
    >
      <div ref={bodyRef} className="pb-4">
        <div className="mb-4 flex flex-wrap items-center gap-2 empty:hidden">
          {searching ? (
            <div className="min-w-0 flex-1 basis-80">
              <RegionSearch<FarmSoilRegion> kind="soil" autoFocus placeholder="다른 리 보기 (예: 청평면 대성리)" onCancel={() => setSearching(false)}
                onPick={(r) => { const f = farms.findBySoil(r.code); if (f) { farms.setActive(f.id); setOther(null) } else setOther(r); setQuery(''); setSearching(false) }} />
            </div>
          ) : (
            <>
              {!docked ? <Action className="max-md:h-11" variant="secondary" onClick={() => rail.setOpen(true)} aria-label={`내 농장 열기, ${farms.farms.length}곳`}><Sprout aria-hidden="true" />내 농장 {farms.farms.length}</Action> : null}
              {!region ? null : !head ? <Action className="max-md:h-11" variant="ghost" onClick={() => setSearching(true)}><MapPin aria-hidden="true" />다른 리</Action> : null}
              {other && active ? <Action className="max-md:h-11" variant="ghost" onClick={() => setOther(null)}>{active.name} 보기</Action> : null}
              {other && !current ? <Action className="max-md:h-11" variant="ghost" onClick={() => { farms.add({ soil: other }); setOther(null) }}><Plus aria-hidden="true" />내 농장에 추가</Action> : null}
            </>
          )}
        </div>
        {added && region ? (
          <p role="status" className="mb-3 flex flex-wrap items-center gap-x-2 rounded-lg bg-muted px-3 py-2 text-label text-foreground">
            내 농장에 담았습니다: ‘{added}’. ‘내 농장’에서 이름을 바꾸거나 뺄 수 있습니다.
            <button type="button" onClick={() => setAdded('')} className="ml-auto min-h-9 rounded-md px-2 text-muted-foreground hover:bg-background max-md:min-h-11">닫기</button>
          </p>
        ) : null}
        {body}
        <footer className="mt-10 border-t border-border pt-4 text-label font-normal text-muted-foreground">
          출처 <a className="text-foreground underline underline-offset-2" href="https://soil.rda.go.kr" target="_blank" rel="noreferrer">농촌진흥청 흙토람 토양검정</a> · 적정 범위는 {SOIL_OPTIMAL_RANGE_SOURCE.organization} <a className="text-foreground underline underline-offset-2" href={SOIL_OPTIMAL_RANGE_SOURCE.url} target="_blank" rel="noreferrer">「{SOIL_OPTIMAL_RANGE_SOURCE.title}」</a> 별표 4(논·밭·과수원·시설재배지별) · 점수는 ORFA 점수 기준(개발 중)
        </footer>
      </div>
    </FarmRailLayout>
  )
}

export default function SoilPage() {
  useEffect(() => {
    const previousTitle = document.title
    document.title = '토양 검정 · ORFA'
    return () => {
      document.title = previousTitle
    }
  }, [])
  return (
    <div className="h-full min-h-0">
      <h1 className="sr-only">토양 검정</h1>
      <SoilPanel />
    </div>
  )
}
