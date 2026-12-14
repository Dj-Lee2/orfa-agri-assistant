import { useMemo, useState } from 'react'
import { cn } from '@/lib/utils'
import {
  FILTER_LABELS, countByFilter, cropSummaries, filterOf, searchCrops, searchPairs, statusLabel,
  type ControlData, type ControlFilter, type ControlPair,
} from '../../../lib/pest-control'
import { withCount } from '../../../lib/materials-display'
import { Card, FilterPills, PageToolbar, ResultMeta, SearchField, StatusBadge } from '../../system'
import { ControlDetail } from './ControlDetail'

// 넓은 화면 보기 — 작물 | 병해충 | 상세 세 칸을 나란히.

const FILTERS: ControlFilter[] = ['all', 'has', 'general', 'none']
const COLUMN_CLASS = 'max-h-[calc(100dvh-13.5rem)] min-h-64 overflow-y-auto rounded-xl border border-border bg-card'
const ROW_CLASS = "relative flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors hover:bg-muted/60 has-[button:focus-visible]:bg-muted/60 has-[button:focus-visible]:outline-2 has-[button:focus-visible]:-outline-offset-2 has-[button:focus-visible]:outline-ring"
const ROW_CURRENT_CLASS = 'bg-[var(--orfa-tint)] shadow-[inset_3px_0_0_var(--orfa-brand)] hover:bg-[var(--orfa-tint)]'
const ROW_BUTTON_CLASS = "min-w-0 break-words text-left font-medium text-foreground after:absolute after:inset-0 after:content-[''] focus-visible:outline-none"
const THREE_PANE_COLUMNS = 'grid-cols-[clamp(9.5rem,17%,11.5rem)_clamp(13.5rem,24%,15.5rem)_minmax(0,1fr)]'

export function ThreePaneView({ data, initialCrop, initialPest }: { data: ControlData; initialCrop: string; initialPest: string }) {
  const crops = useMemo(() => cropSummaries(data.pairs), [data])
  const [cropQuery, setCropQuery] = useState('')
  const [pestQuery, setPestQuery] = useState('')
  const [filter, setFilter] = useState<ControlFilter>('all')
  const [crop, setCrop] = useState(() => (crops.some((row) => row.crop === initialCrop) ? initialCrop : crops.some((row) => row.crop === '고추') ? '고추' : crops[0]?.crop ?? ''))
  const [pest, setPest] = useState(initialPest || '탄저병')

  const cropRows = useMemo(() => searchCrops(crops, cropQuery), [crops, cropQuery])
  const matched = useMemo(() => searchPairs(data.pairs, pestQuery, crop), [data, pestQuery, crop])
  const counts = useMemo(() => countByFilter(matched), [matched])
  const pairs = useMemo(() => (filter === 'all' ? matched : matched.filter((pair) => filterOf(pair) === filter)), [matched, filter])
  const active: ControlPair | null = pairs.find((pair) => pair.pest === pest) ?? pairs[0] ?? null

  return (
    <>
      <PageToolbar start={(
        <div className={cn('grid w-full gap-3', THREE_PANE_COLUMNS)}>
          <SearchField value={cropQuery} onChange={setCropQuery} placeholder="작물" label="작물 검색어" />
          <SearchField value={pestQuery} onChange={setPestQuery} placeholder="병해충" label="병해충 검색어" />
          <FilterPills
            label="방제 수단 유무"
            value={filter}
            onChange={setFilter}
            options={FILTERS.map((key) => ({ value: key, label: withCount(FILTER_LABELS[key], counts[key]) }))}
          />
        </div>
      )} />

      <ResultMeta count={pairs.length} aside={`문헌 ${data.books}권 · ${data.built} 기준`} />

      <div className={cn('grid items-start gap-3', THREE_PANE_COLUMNS)}>
        <ul aria-label="작물" className={cn(COLUMN_CLASS, 'divide-y divide-border')}>
          {cropRows.map((row) => (
            <li key={row.crop} className={cn(ROW_CLASS, row.crop === crop && ROW_CURRENT_CLASS)}>
              <button
                type="button"
                aria-current={row.crop === crop ? 'true' : undefined}
                onClick={() => { setCrop(row.crop); setPestQuery(''); setFilter('all') }}
                className={ROW_BUTTON_CLASS}
              >
                {row.crop}
              </button>
              <span className="shrink-0 text-label text-muted-foreground tabular-nums">{row.pairs}</span>
            </li>
          ))}
        </ul>

        <ul aria-label={`${crop} 병해충`} className={cn(COLUMN_CLASS, 'divide-y divide-border')}>
          {pairs.map((pair) => {
            const current = active !== null && pair.pest === active.pest
            return (
              <li key={pair.pest} className={cn(ROW_CLASS, current && ROW_CURRENT_CLASS)}>
                <button type="button" aria-current={current ? 'true' : undefined} onClick={() => setPest(pair.pest)} className={ROW_BUTTON_CLASS}>
                  {pair.pest}
                </button>
                <StatusBadge tone={filterOf(pair) === 'has' ? 'info' : 'neutral'}>{statusLabel(pair)}</StatusBadge>
              </li>
            )
          })}
          {pairs.length === 0 ? <li className="px-3 py-3 text-label text-muted-foreground">해당하는 병해충 없음</li> : null}
        </ul>

        {active ? (
          <Card as="section" aria-label={`${active.crop} ${active.pest}`} className={cn(COLUMN_CLASS, 'shadow-none')}>
            <h2 className="text-heading text-foreground">{active.crop} {active.pest}</h2>
            <p className="mb-3 mt-0.5 text-label text-muted-foreground tabular-nums">{active.kind} · 문헌 {active.books}권</p>
            <ControlDetail key={`${active.crop}-${active.pest}`} pair={active} data={data} />
          </Card>
        ) : <div />}
      </div>
    </>
  )
}
