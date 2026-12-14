// 내 농장 화면 부품 — 오른쪽 사이드바 틀, 농장 목록, 지역 검색, 날씨 아이콘.
// 화면은 제 일만(DESIGN.md 규칙 6): 사이드바는 그 화면의 정보(기상 = 비·바람, 토양 = 담은 필지)만 덧붙인다.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Check, Cloud, CloudDrizzle, CloudRain, CloudSnow, CloudSun, PanelRightClose, Pencil, Plus, Search, Sun, Trash2, X } from 'lucide-react'
import { fetchAddressSearch, fetchWeatherSearch } from '@/api/dashboard'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet'
import { weatherLabel, type FarmSoilRegion, type FarmWeatherRegion } from '@/lib/farm-store'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { cn } from '@/lib/utils'
import type { Farm, FarmRailApi, FarmsApi } from './use-farms'
import { isCommitEnter } from '@/lib/ime'
import { scrollOptionIntoList } from '@/lib/listbox-scroll'

/** 본문 + 오른쪽 '내 농장'. 넓은 화면은 옆에 붙고, 좁은 화면은 오른쪽 서랍 */
/** empty = 내 농장 0곳. 그때는 본문이 지역 검색(농장 추가)을 이미 보여 주므로 옆에 붙는 칸을 그리지 않는다
 *  (같은 '추가'가 두 곳 + 화면 높이 전체 빈 칸이 되던 것, 2026-11 unslop 검토). 휴대폰 서랍은 그대로. */
export function FarmRailLayout({ rail, api, empty = false, children }: { rail: ReactNode; api: FarmRailApi; empty?: boolean; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0">
      <div className={cn('min-w-0 flex-1 overflow-y-auto', api.docked && api.open && !empty && 'orfa-rail-body')} data-page-scroll>
        <div className="orfa-ui orfa-ui--wide">{children}</div>
      </div>
      {api.docked ? (
        api.open && !empty ? (
          <aside aria-label="내 농장" className="h-full w-[300px] shrink-0 overflow-y-auto border-l border-border bg-[var(--orfa-rail)]">{rail}</aside>
        ) : null
      ) : (
        <Sheet open={api.open} onOpenChange={(open) => api.setOpen(open)}>
          <SheetContent side="right" showCloseButton={false} className="w-[88%] max-w-sm gap-0 overflow-y-auto bg-[var(--orfa-rail)] p-0">
            <SheetTitle className="sr-only">내 농장</SheetTitle>
            <SheetDescription className="sr-only">저장한 농장을 고르거나 새로 추가합니다</SheetDescription>
            {rail}
          </SheetContent>
        </Sheet>
      )}
    </div>
  )
}

function FarmNameEdit({ farm, farms }: { farm: Farm; farms: FarmsApi }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(farm.name)
  if (!editing) {
    return (
      <button type="button" onClick={() => { setDraft(farm.name); setEditing(true) }} className="inline-flex h-11 items-center gap-1 rounded-md px-2 text-label text-muted-foreground hover:bg-muted hover:text-foreground">
        <Pencil className="size-3.5" aria-hidden="true" />이름 바꾸기
      </button>
    )
  }
  return (
    <form className="flex basis-full items-center gap-1" onSubmit={(e) => { e.preventDefault(); farms.rename(farm.id, draft); setEditing(false) }}>
      <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={20} aria-label="농장 이름"
        onKeyDown={(e) => { if (e.key === 'Escape') setEditing(false) }}
        className="h-11 min-w-0 flex-1 rounded-md border border-border bg-background px-2.5 text-body text-foreground outline-none focus:ring-2 focus:ring-ring" />
      <button type="submit" aria-label="이름 저장" className="inline-flex size-11 items-center justify-center rounded-md hover:bg-muted"><Check className="size-4" aria-hidden="true" /></button>
    </form>
  )
}

/**
 * 농장 목록. currentId = 본문이 보여 주는 농장(본문이 농장 밖 지역이면 null).
 * extra = 농장 줄 아래 그 화면 정보(기상: 24시간 비·바람, 토양: 담은 필지).
 */
export function FarmRail({ farms, currentId, onPick, extra, onClose }: {
  farms: FarmsApi
  currentId: string | null
  onPick: (farm: Farm) => void
  extra: (farm: Farm, current: boolean) => ReactNode
  onClose: () => void
  /** 어느 화면의 오른쪽 칸인지(부르는 쪽 표시용) */
  page: 'weather' | 'soil'
}) {
  const [adding, setAdding] = useState(false)
  const [confirmId, setConfirmId] = useState<string | null>(null)
  return (
    <div className="flex min-h-full flex-col">
      <div className="sticky top-0 z-10 flex h-14 items-center gap-2 border-b border-border bg-[var(--orfa-rail)] px-4">
        <h2 className="text-subheading text-foreground">내 농장</h2>
        <span className="text-label font-normal text-muted-foreground">{farms.farms.length}곳</span>
        <button type="button" onClick={onClose} aria-label="내 농장 닫기" className="ml-auto inline-flex size-11 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
          <PanelRightClose className="size-[18px] max-xl:hidden" aria-hidden="true" />
          <X className="size-[18px] xl:hidden" aria-hidden="true" />
        </button>
      </div>

      {farms.farms.length ? (
        <ul className="px-2 py-2" aria-label="농장 목록">
          {farms.farms.map((farm) => {
            const current = farm.id === currentId
            return (
              <li key={farm.id} className={cn('relative rounded-lg', current && 'bg-card shadow-[0_0_0_1px_var(--color-border)]')}>
                {current ? <span aria-hidden="true" className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-foreground" /> : null}
                <button type="button" aria-current={current ? 'true' : undefined} onClick={() => onPick(farm)}
                  className={cn('block w-full rounded-lg px-3 pt-2.5 text-left', !current && 'pb-2.5 hover:bg-muted')}>
                  <span className="block truncate text-subheading text-foreground">{farm.name}</span>
                  <span className="block truncate text-label font-normal text-muted-foreground">{farm.label.split(' ').slice(1).join(' ')}</span>
                </button>
                <div className={cn('px-3', current ? 'pb-3 pt-1.5' : '-mt-1 pb-2.5')}>{extra(farm, current)}</div>
                {current ? (
                  <div className="flex flex-wrap items-center gap-1 border-t border-border/70 px-1.5 py-1">
                    <FarmNameEdit farm={farm} farms={farms} />
                    {confirmId === farm.id ? (
                      <span className="ml-auto inline-flex items-center gap-1 text-label">
                        <span className="text-muted-foreground">담은 필지도 빠집니다</span>
                        <button type="button" onClick={() => { farms.remove(farm.id); setConfirmId(null) }} className="h-11 rounded-md px-2 font-medium text-danger hover:bg-danger-soft">빼기</button>
                        <button type="button" onClick={() => setConfirmId(null)} className="h-11 rounded-md px-2 text-muted-foreground hover:bg-muted">취소</button>
                      </span>
                    ) : (
                      <button type="button" onClick={() => setConfirmId(farm.id)} className="ml-auto inline-flex h-11 items-center gap-1 rounded-md px-2 text-label text-muted-foreground hover:bg-muted hover:text-danger">
                        <Trash2 className="size-3.5" aria-hidden="true" />농장에서 빼기
                      </button>
                    )}
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : (
        <div className="px-4 py-6">
          {/* 설명은 본문 첫 화면('내 농장을 추가하세요')이 이미 한다 — 여기서는 상태 한 줄만 */}
          <p className="text-body text-muted-foreground">아직 내 농장이 없습니다</p>
        </div>
      )}

      <div className="px-3 pb-4">
        {adding ? (
          <RegionSearch<FarmSoilRegion> kind="soil" autoFocus placeholder="리 이름 (예: 회곡리)" onCancel={() => setAdding(false)}
            onPick={(region) => { farms.add({ soil: region }); setAdding(false) }} />
        ) : (
          <button type="button" onClick={() => setAdding(true)} className="inline-flex h-11 w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--orfa-line-strong)] bg-background text-label font-medium text-foreground hover:bg-muted">
            <Plus className="size-4" aria-hidden="true" />농장 추가
          </button>
        )}
      </div>

      {/* 서랍(1280px 미만)은 엄지가 닿는 아래쪽에도 닫기 */}
      <div className="mt-auto px-3 pb-3 xl:hidden">
        <button type="button" onClick={onClose} className="inline-flex h-11 w-full items-center justify-center rounded-lg border border-border bg-background text-label font-medium text-foreground hover:bg-muted">닫기</button>
      </div>
      <p className="border-t border-border px-4 py-3 text-label font-normal text-muted-foreground xl:mt-auto">
        내 농장은 이 기기 브라우저에만 저장됩니다. 기상과 토양 검정 화면이 함께 씁니다.
      </p>
    </div>
  )
}

// ── 지역 검색 — 기상은 격자 지역, 토양은 법정동(리·리 없는 동)

type Choice<T> = { key: string; label: string; value: T }

function useRegionSearch(kind: 'weather' | 'soil', query: string) {
  const [state, setState] = useState<{ q: string; items: Choice<FarmWeatherRegion | FarmSoilRegion>[] }>({ q: '', items: [] })
  const q = query.trim()
  useEffect(() => {
    if (q.length < 2) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      const run: Promise<Choice<FarmWeatherRegion | FarmSoilRegion>[]> = kind === 'weather'
        ? fetchWeatherSearch(q).then((items) => items.filter((i) => i.level === 'dong' && i.dong).map((i) => {
          const value: FarmWeatherRegion = { sido: i.sido, sigungu: i.sigungu, dong: i.dong, ri: i.ri ?? '', forecastArea: '' }
          return { key: weatherLabel(value), label: weatherLabel(value), value }
        }))
        : fetchAddressSearch(q, { leafOnly: true }).then((res) => (res.items ?? []).map((i) => ({ key: i.code, label: i.address ?? '', value: { code: i.code, label: i.address ?? '' } })))
      run.then((items) => { if (!cancelled) setState({ q, items }) }).catch(() => { if (!cancelled) setState({ q, items: [] }) })
    }, 180)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [kind, q])
  return { searching: q.length >= 2 && state.q !== q, items: q.length >= 2 && state.q === q ? state.items : [] }
}

export function RegionSearch<T extends FarmWeatherRegion | FarmSoilRegion>({ kind, onPick, autoFocus, placeholder, className, onCancel, size = 'md', id }: {
  kind: 'weather' | 'soil'
  onPick: (value: T) => void
  autoFocus?: boolean
  placeholder?: string
  className?: string
  onCancel?: () => void
  size?: 'md' | 'lg'
  id?: string
}) {
  const [query, setQuery] = useState('')
  const { searching, items } = useRegionSearch(kind, query)
  const ref = useRef<HTMLInputElement>(null)
  // ↑↓로 고를 칸(콤보 상자) — 결과가 바뀌면 첫 칸부터
  const [activeIndex, setActiveIndex] = useState(0)
  const listId = `${id ?? `region-search-${kind}`}-list`
  useEffect(() => { setActiveIndex(0) }, [items])
  useEffect(() => { if (autoFocus) ref.current?.focus() }, [autoFocus])
  const open = query.trim().length >= 2
  const showList = open && !searching && items.length > 0
  const pick = (value: T) => { onPick(value); setQuery('') }
  // ↑↓로 움직인 칸이 목록(최대 288px) 밖이면 그 칸이 보이게 목록만 굴린다
  const listRef = useRef<HTMLUListElement>(null)
  const activeOptionId = showList ? `${listId}-${activeIndex}` : undefined
  useEffect(() => {
    if (activeOptionId) scrollOptionIntoList(listRef.current, document.getElementById(activeOptionId))
  }, [activeOptionId])
  return (
    <div className={cn('relative', className)}>
      <Search aria-hidden="true" className={cn('pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground', size === 'lg' ? 'size-5' : 'size-4')} />
      <input
        ref={ref}
        id={id}
        type="search"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') onCancel?.()
          if (e.key === 'ArrowDown' && showList) { e.preventDefault(); setActiveIndex((i) => Math.min(items.length - 1, i + 1)) }
          if (e.key === 'ArrowUp' && showList) { e.preventDefault(); setActiveIndex((i) => Math.max(0, i - 1)) }
          if (isCommitEnter(e) && items[activeIndex] && showList) { e.preventDefault(); pick(items[activeIndex].value as T) } // 한글 조합 확정 Enter에서는 고르지 않음
        }}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={activeOptionId}
        placeholder={placeholder ?? '읍·면·동이나 리 이름 (예: 봉황면 철천리)'}
        aria-label={kind === 'weather' ? '기상 지역 검색' : '토양 검정 지역 검색'}
        autoComplete="off"
        className={cn('w-full rounded-lg border border-border bg-background pl-10 pr-11 text-foreground outline-none placeholder:text-muted-foreground focus:border-foreground/40 focus:ring-2 focus:ring-ring [&::-webkit-search-cancel-button]:hidden', size === 'lg' ? 'h-14 text-[1.0625rem]' : 'h-11 text-body')}
      />
      {onCancel ? (
        <button type="button" onClick={onCancel} aria-label="검색 닫기" className="absolute right-1 top-1/2 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted">
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      {open ? (
        <div className="absolute inset-x-0 top-[calc(100%+6px)] z-30 overflow-hidden rounded-xl border border-border bg-popover shadow-[0_1px_3px_rgba(0,0,0,0.08),0_8px_24px_-8px_rgba(0,0,0,0.16)]">
          {searching ? <p className="px-4 py-3 text-body text-muted-foreground">찾는 중…</p>
            : items.length ? (
              <ul ref={listRef} id={listId} role="listbox" aria-label="검색 결과" className="max-h-72 overflow-y-auto py-1">
                {items.map((item, index) => (
                  <li key={item.key} id={`${listId}-${index}`} role="option" aria-selected={index === activeIndex}
                    onMouseDown={(e) => e.preventDefault()} onMouseEnter={() => setActiveIndex(index)} onClick={() => pick(item.value as T)}
                    className={cn('block min-h-11 w-full cursor-pointer px-4 py-2.5 text-left text-body text-foreground', index === activeIndex ? 'bg-muted' : 'hover:bg-muted')}>
                    {item.label}
                  </li>
                ))}
              </ul>
            ) : <p className="px-4 py-3 text-body text-muted-foreground">찾는 지역이 없습니다. 읍·면·동이나 리 이름으로 찾아 보세요.</p>}
        </div>
      ) : null}
    </div>
  )
}

// ── 날씨 아이콘·풍향 화살표

export function SkyIcon({ sky, className }: { sky: string; className?: string }) {
  const Icon = sky === '맑음' ? Sun : sky === '구름 많음' ? CloudSun : sky === '비' ? CloudRain : sky === '눈' ? CloudSnow : sky === '소나기' ? CloudDrizzle : Cloud
  return <Icon aria-hidden="true" strokeWidth={1.6} className={cn('shrink-0', sky === '맑음' ? 'text-sun' : sky === '비' || sky === '소나기' ? 'text-rain' : 'text-muted-foreground', className)} />
}

/** 바람이 불어 가는 쪽을 가리킨다(풍향 = 불어 오는 쪽) */
export function WindArrow({ deg, className }: { deg: number | null; className?: string }) {
  if (deg == null) return null
  return <ArrowUp aria-hidden="true" strokeWidth={2.2} className={cn('shrink-0', className)} style={{ rotate: `${(deg + 180) % 360}deg` }} />
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-md bg-muted motion-reduce:animate-none', className)} />
}
