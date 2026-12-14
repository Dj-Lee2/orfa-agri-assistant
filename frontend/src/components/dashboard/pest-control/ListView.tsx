import { useMemo, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import {
  FILTER_LABELS, countByFilter, cropSummaries, filterOf, searchPairs, statusLabel,
  type ControlData, type ControlFilter, type ControlPair,
} from '../../../lib/pest-control'
import { withCount } from '../../../lib/materials-display'
import { Action, EmptyState, FilterPills, PageToolbar, ResultMeta, SearchField, StatusBadge } from '../../system'
import { ControlDetail } from './ControlDetail'

// 좁은 화면(휴대폰·좁은 창) 보기 — 작물 목록 → 그 작물의 병해충 → 줄을 누르면 상세 창.

const PAGE_SIZE = 30
const FILTERS: ControlFilter[] = ['all', 'has', 'general', 'none']
const ROW_CLASS = "relative flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/60 has-[button:focus-visible]:bg-muted/60 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring max-md:min-h-11"
const ROW_BUTTON_CLASS = "min-w-0 break-words text-left font-semibold text-foreground after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"

const pairKey = (pair: ControlPair) => `${pair.crop}\u0000${pair.pest}`

export function ListView({ data, initialCrop }: { data: ControlData; initialCrop: string }) {
  const crops = useMemo(() => cropSummaries(data.pairs), [data])
  const [query, setQuery] = useState('')
  const [crop, setCrop] = useState<string | null>(() => (crops.some((row) => row.crop === initialCrop) ? initialCrop : null))
  const [filter, setFilter] = useState<ControlFilter>('all')
  const [shown, setShown] = useState(PAGE_SIZE)
  const [picked, setPicked] = useState<ControlPair | null>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  // 창을 열면 첫 출처 링크가 아니라 내용 맨 위에 초점을 둔다
  const dialogBodyRef = useRef<HTMLDivElement>(null)

  const browsingCrops = crop === null && query.trim() === ''
  const matched = useMemo(() => (browsingCrops ? [] : searchPairs(data.pairs, query, crop)), [data, browsingCrops, query, crop])
  const counts = useMemo(() => countByFilter(matched), [matched])
  const pairs = useMemo(() => (filter === 'all' ? matched : matched.filter((pair) => filterOf(pair) === filter)), [matched, filter])
  const chooseCrop = (next: string | null) => { setCrop(next); setQuery(''); setFilter('all'); setShown(PAGE_SIZE) }
  const total = browsingCrops ? crops.length : pairs.length

  return (
    <>
      <PageToolbar start={(
        <div className="w-full sm:w-[28rem]">
          <SearchField
            value={query}
            onChange={(next) => { setQuery(next); setShown(PAGE_SIZE) }}
            placeholder={crop === null ? '작물, 병해충 (예: 고추 탄저병)' : `${crop} 병해충`}
            label="작물·병해충 검색어"
          />
        </div>
      )}>
        {crop !== null ? (
          <button
            type="button"
            onClick={() => chooseCrop(null)}
            aria-label={`${crop} 선택 해제`}
            className="inline-flex h-9 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border border-primary bg-card pl-3 pr-2 text-label text-primary max-md:h-11"
          >
            {crop}
            <X className="size-4" aria-hidden="true" />
          </button>
        ) : null}
        {browsingCrops ? null : (
          <FilterPills
            label="방제 수단 유무"
            value={filter}
            onChange={(next: ControlFilter) => { setFilter(next); setShown(PAGE_SIZE) }}
            options={FILTERS.map((key) => ({ value: key, label: withCount(FILTER_LABELS[key], counts[key]) }))}
          />
        )}
      </PageToolbar>

      <ResultMeta count={total} unit={browsingCrops ? '개 작물' : '건'} aside={`문헌 ${data.books}권 · ${data.built} 기준`} />

      {total === 0 ? (
        <EmptyState title="찾는 작물·병해충이 없습니다">검색어를 줄이거나 다른 이름으로 찾아보세요.</EmptyState>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {browsingCrops ? crops.slice(0, shown).map((row) => (
            <li key={row.crop} className={ROW_CLASS}>
              <button type="button" onClick={() => chooseCrop(row.crop)} className={ROW_BUTTON_CLASS}>{row.crop}</button>
              <p className="shrink-0 text-label text-muted-foreground tabular-nums">
                병해충 {row.pairs}{row.none ? ` · 문헌에 없음 ${row.none}` : ''}
              </p>
            </li>
          )) : pairs.slice(0, shown).map((pair) => (
            <li key={pairKey(pair)} className={ROW_CLASS}>
              <div className="min-w-0">
                <button type="button" onClick={() => { setPicked(pair); setDialogOpen(true) }} className={ROW_BUTTON_CLASS}>
                  {crop === null ? `${pair.crop} ${pair.pest}` : pair.pest}
                </button>
                <p className="text-label text-muted-foreground tabular-nums">{pair.kind} · 문헌 {pair.books}권</p>
              </div>
              <StatusBadge tone={filterOf(pair) === 'has' ? 'info' : 'neutral'}>{statusLabel(pair)}</StatusBadge>
            </li>
          ))}
        </ul>
      )}
      {total > shown ? (
        <div className="mt-3 flex justify-center">
          <Action variant="secondary" onClick={() => setShown((value) => value + PAGE_SIZE)}>
            더 보기 ({shown.toLocaleString('ko-KR')}/{total.toLocaleString('ko-KR')})
          </Action>
        </div>
      ) : null}

      {picked ? (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent initialFocus={dialogBodyRef} className="max-h-[88dvh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader className="pr-8">
              <DialogTitle className="text-heading">{picked.crop} {picked.pest}</DialogTitle>
              <DialogDescription className="text-label tabular-nums">{picked.kind} · 문헌 {picked.books}권</DialogDescription>
            </DialogHeader>
            <div ref={dialogBodyRef} tabIndex={-1} className="min-w-0 outline-none">
              <ControlDetail pair={picked} data={data} />
            </div>
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}
