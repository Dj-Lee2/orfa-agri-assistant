// 토양 검정 부품 — 필지 목록·지번 입력·측정값 표(값·단위·적정 범위)·검정 이력·ORFA 점수·지역 평균.
// 적정 범위·상태는 soil-field-display(농촌진흥청 고시 토지이용별 범위), 점수는 백엔드 soil_scoring(ORFA 점수 기준) 값을 쓴다.
import { useEffect, useId, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Search, Sprout, X } from 'lucide-react'
import type { SoilItem, SoilScoreSummary } from '@/types/dashboard'
import { formatSoilExamDate, formatSoilOverallScore, makeSoilFieldCoreMetrics, soilExtraRangeText, soilRangeBasisLabel, soilRangeBasisNote, type SoilFieldCoreMetric } from '@/lib/soil-field-display'
import { findLots, isOffRange, metricName, nearLots, offRangeMetrics, parcelKey, soilAllClearText, soilRangeText, soilValueText, type SoilParcel } from '@/lib/soil-parcels'
import { useElementWidth } from '@/components/farm/use-farms'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { cn } from '@/lib/utils'

const SOIL_TERMS: [string, string][] = [
  ['pH', '흙이 산성(7보다 작음)인지 알칼리성(7보다 큼)인지. 작물 대부분은 6~6.5 안팎에서 잘 자랍니다.'],
  ['유기물 g/kg', '흙 1kg에 든 유기물(썩은 풀·퇴비 등) 그램 수. 많을수록 흙이 부드럽고 양분을 오래 잡습니다.'],
  ['유효인산 mg/kg', '작물이 바로 쓸 수 있는 인산의 양. 많이 넘치면 인산 비료를 줄입니다.'],
  ['칼륨 cmol⁺/kg', '흙이 붙잡고 있는 칼륨의 양. cmol⁺/kg는 흙 1kg이 붙잡은 양분 알갱이 수를 세는 단위입니다.'],
  ['EC dS/m', '전기전도도 — 흙에 녹아 있는 염류(비료 성분)의 짙기. 높으면 비료가 쌓였다는 뜻이라 웃거름을 줄입니다.'],
]

// 핵심 5개 밖의 항목 — 값·단위와 고시 범위(있을 때)만 보여 주고 적정·부족 판정은 하지 않는다
const EXTRA_FIELDS: { key: 'ca' | 'mg' | 'vldsia'; label: string; unit: string }[] = [
  { key: 'ca', label: '칼슘(Ca)', unit: 'cmol+/kg' },
  { key: 'mg', label: '마그네슘(Mg)', unit: 'cmol+/kg' },
  { key: 'vldsia', label: '유효규산', unit: 'mg/kg' },
]

function RangeBar({ m }: { m: SoilFieldCoreMetric }) {
  const width = Math.max(3, m.optimalEndPercent - m.optimalStartPercent)
  return (
    <div className="relative h-1.5 w-full rounded-full bg-muted" aria-hidden="true">
      <div className="absolute inset-y-0 rounded-full bg-success/25" style={{ left: `${m.optimalStartPercent}%`, width: `${width}%` }} />
      {m.markerPercent != null ? (
        <div className={cn('absolute top-1/2 size-3 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-background', isOffRange(m) ? 'bg-caution' : 'bg-foreground')} style={{ left: `${m.markerPercent}%` }} />
      ) : null}
    </div>
  )
}

/** 최신 검정값 — 항목 · 측정값(단위) · 범위 막대 · 적정 범위와 상태. 좁으면 막대를 값 아래로 */
export function MetricTable({ item }: { item: SoilItem }) {
  const metrics = makeSoilFieldCoreMetrics(item)
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const narrow = width > 0 && width < 560
  return (
    <div ref={ref}>
      <table className="w-full table-fixed tabular-nums">
        <caption className="sr-only">측정값·단위·적정 범위</caption>
        <colgroup>
          <col className={narrow ? 'w-[84px]' : 'w-[110px]'} />
          <col className={narrow ? '' : 'w-[150px]'} />
          {!narrow ? <col /> : null}
          <col className={narrow ? 'w-[124px]' : 'w-[176px]'} />
        </colgroup>
        <thead className={narrow ? 'sr-only' : ''}>
          <tr className="text-left text-label text-muted-foreground">
            <th scope="col" className="pb-2 font-medium">항목</th>
            <th scope="col" className="pb-2 font-medium">측정값</th>
            {!narrow ? <th scope="col" className="pb-2 font-medium"><span className="sr-only">적정 범위 안 위치</span></th> : null}
            <th scope="col" className="pb-2 pl-4 font-medium">적정 범위</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => (
            <tr key={m.key} className="border-t border-border/70 align-middle">
              <th scope="row" className="py-2.5 pr-2 text-left text-body font-medium text-foreground">{m.key === 'k' ? '칼륨(K)' : m.label}</th>
              <td className="py-2.5">
                <span className="text-heading text-foreground">{soilValueText(item[m.key])}</span>
                {m.unit ? <span className="ml-1 text-label font-normal text-muted-foreground">{m.unit}</span> : null}
                {narrow ? <span className="mt-1 block"><RangeBar m={m} /></span> : null}
              </td>
              {!narrow ? <td className="px-4 py-2.5"><RangeBar m={m} /></td> : null}
              <td className={cn('py-2.5', narrow ? 'pl-3' : 'pl-4')}>
                <span className="block text-label font-normal text-foreground">{soilRangeText(m)}</span>
                <span className={cn('text-label', isOffRange(m) ? 'font-semibold text-caution' : m.status === 'optimal' ? 'font-medium text-success' : 'font-normal text-muted-foreground')}>{m.statusLabel}</span>
              </td>
            </tr>
          ))}
          {EXTRA_FIELDS.map((f) => (
            <tr key={f.key} className="border-t border-border/70 align-middle">
              <th scope="row" className="py-2 pr-2 text-left text-body font-normal text-subtle">{f.label}</th>
              <td className="py-2"><span className="text-subheading font-medium text-foreground">{soilValueText(item[f.key])}</span><span className="ml-1 text-label font-normal text-muted-foreground">{f.unit}</span></td>
              {!narrow ? <td /> : null}
              <td className={cn('py-2 text-label font-normal text-muted-foreground', narrow ? 'pl-3' : 'pl-4')}>{soilExtraRangeText(f.key, item.exam_type) ? `${soilExtraRangeText(f.key, item.exam_type)} ${f.unit}` : '기준 없음'}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-2 text-label font-normal text-muted-foreground">초록 띠 = 적정 범위(농촌진흥청 고시 · {soilRangeBasisLabel(item.exam_type)}) · 칼슘·마그네슘·유효규산은 범위만 보여 주고 판정하지 않습니다.{soilRangeBasisNote(item.exam_type) ? ` ${soilRangeBasisNote(item.exam_type)}` : ''}</p>
      {/* 검정 용어를 그 자리에서 풀어 준다(2026-11 UX 점검 — 처음 보는 농업인) */}
      <details className="group mt-2">
        <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 text-label text-foreground [&::-webkit-details-marker]:hidden">
          <ChevronRight className="size-4 text-muted-foreground transition-[rotate] duration-150 group-open:rotate-90" aria-hidden="true" />용어 풀이
        </summary>
        <dl className="mt-1 grid gap-x-4 gap-y-1.5 text-label sm:grid-cols-[8rem_minmax(0,1fr)]">
          {SOIL_TERMS.map(([term, text]) => (
            <div key={term} className="contents">
              <dt className="font-medium text-foreground">{term}</dt>
              <dd className="font-normal text-subtle">{text}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  )
}

/** 검정 이력 — 최신 포함, 적정 범위를 벗어난 값은 노란 글자 */
export function HistoryTable({ parcel }: { parcel: SoilParcel }) {
  const rows: SoilItem[] = [parcel, ...parcel.soil_field_history_items]
  const captionId = useId()
  return (
    <>
    {/* 좁으면 옆으로 미는 표 — 키보드로도 밀 수 있게 이름 붙은 영역 + Tab 한 칸(Safari는 스크롤 상자에 초점이 가지 않는다) */}
    <div className="-mx-1 overflow-x-auto rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" role="region" aria-labelledby={captionId} tabIndex={0}>
      <table className="w-full min-w-[520px] tabular-nums">
        <caption id={captionId} className="sr-only">검정 이력, 최신 순</caption>
        <thead>
          <tr className="text-right text-label text-muted-foreground">
            <th scope="col" className="pb-2 pl-1 text-left font-medium">검정일</th>
            <th scope="col" className="pb-2 font-medium">pH</th>
            <th scope="col" className="pb-2 font-medium">유기물</th>
            <th scope="col" className="pb-2 font-medium">유효인산</th>
            <th scope="col" className="pb-2 font-medium">칼륨</th>
            <th scope="col" className="pb-2 font-medium">EC</th>
            <th scope="col" className="pb-2 pr-1 font-medium">ORFA 점수</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => {
            const metrics = Object.fromEntries(makeSoilFieldCoreMetrics(row).map((m) => [m.key, m]))
            const cell = (k: 'acid' | 'om' | 'vldpha' | 'k' | 'elcd') => (
              <td className={cn('py-1.5 text-right text-body', isOffRange(metrics[k]) ? 'text-caution' : 'text-foreground')}>{soilValueText(row[k])}</td>
            )
            return (
              <tr key={`${row.exam_day}-${row.exam_type}-${i}`} className={cn('border-t border-border/70', i === 0 && 'font-semibold')}>
                <th scope="row" className="py-1.5 pl-1 text-left text-body font-normal text-foreground">
                  {formatSoilExamDate(row.exam_day)}{i === 0 ? <span className="ml-1.5 text-label text-muted-foreground">최신</span> : null}{row.exam_type !== parcel.exam_type ? ` · ${row.exam_type}` : ''}
                </th>
                {cell('acid')}{cell('om')}{cell('vldpha')}{cell('k')}{cell('elcd')}
                <td className="py-1.5 pr-1 text-right text-body text-muted-foreground">{formatSoilOverallScore(row.overall_score)}</td>
              </tr>
            )
          })}
        </tbody>
      </table>
      <p className="mt-1 text-label font-normal text-muted-foreground">노란 글자 = 그 회차에 적정 범위를 벗어난 값</p>
    </div>
    </>
  )
}

export function ScoreBlock({ parcel }: { parcel: SoilParcel }) {
  const metrics = makeSoilFieldCoreMetrics(parcel)
  return (
    <div>
      <p className="text-body text-foreground"><span className="text-heading tabular-nums">{formatSoilOverallScore(parcel.overall_score)}</span> <span className="text-muted-foreground">/ 100</span></p>
      <ul className="mt-2 grid grid-cols-5 gap-2 text-center max-sm:grid-cols-3">
        {metrics.map((m) => (
          <li key={m.key}>
            <span className="block text-label text-muted-foreground">{metricName(m)}</span>
            {/* 점수는 적정 범위와 다른 기준이라 범위 상태로 칠하지 않는다 */}
            <span className="block text-subheading tabular-nums text-foreground">{m.score ?? '–'}</span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-label font-normal text-muted-foreground">ORFA 점수 기준(개발 중)으로 매긴 5개 항목 점수(0~100)를 똑같이 20%씩 평균한 값입니다. 적정 범위(농촌진흥청 고시)와 다른 기준이라, 범위 안이어도 점수가 낮거나 범위를 벗어나도 점수가 높을 수 있습니다.</p>
    </div>
  )
}

/** 지역 평균 — 개별 필지 결과가 아님을 첫 줄에, 이 필지와 두 열로 나눠 비교 */
export function RegionAverage({ summary, parcel, regionLabel }: { summary: SoilScoreSummary; parcel: SoilParcel; regionLabel: string }) {
  const metrics = Object.fromEntries(makeSoilFieldCoreMetrics(parcel).map((m) => [m.key, m]))
  return (
    <div>
      <p className="text-label font-normal text-muted-foreground">{regionLabel} · 검정 {summary.count.toLocaleString('ko-KR')}건(과거 검정 포함)의 평균 — 개별 필지 결과가 아닙니다.</p>
      <p className="mt-2 text-body text-foreground">지역 평균 ORFA 점수 <span className="text-heading tabular-nums">{summary.avg_score}점</span> <span className="text-muted-foreground">· {summary.grade} · 최저 {summary.min_score} · 최고 {summary.max_score}</span></p>
      <table className="mt-3 w-full max-w-md tabular-nums">
        <caption className="sr-only">항목 점수 — 이 필지와 지역 평균</caption>
        <thead>
          <tr className="text-right text-label text-muted-foreground">
            <th scope="col" className="pb-1.5 text-left font-medium">항목 점수</th>
            <th scope="col" className="pb-1.5 font-medium">이 필지</th>
            <th scope="col" className="pb-1.5 font-medium">지역 평균</th>
          </tr>
        </thead>
        <tbody>
          {Object.entries(summary.field_averages).map(([key, value]) => (
            <tr key={key} className="border-t border-border/70">
              <th scope="row" className="py-1.5 text-left text-body font-normal text-foreground">{key === 'k' ? '칼륨' : value.label}</th>
              <td className="py-1.5 text-right text-body font-semibold text-foreground">{metrics[key]?.score ?? '–'}</td>
              <td className="py-1.5 text-right text-body text-muted-foreground">{value.avg_score}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function LotInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor="soil-lot" className="text-label text-muted-foreground">내 필지 지번</label>
      <div className="relative mt-1.5">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 top-1/2 size-5 -translate-y-1/2 text-muted-foreground" />
        <input id="soil-lot" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder="예: 1290, 1062-2" autoComplete="off"
          className="h-11 w-full rounded-lg border border-border bg-background pl-11 pr-11 text-body font-semibold text-foreground tabular-nums outline-none placeholder:font-normal placeholder:text-muted-foreground focus:border-foreground/40 focus:ring-2 focus:ring-ring [&::-webkit-search-cancel-button]:hidden" />
        {value ? <button type="button" aria-label="지번 지우기" onClick={() => onChange('')} className="absolute right-1 top-1/2 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:bg-muted"><X className="size-4" aria-hidden="true" /></button> : null}
      </div>
    </div>
  )
}

function ParcelRow({ p, selected, onSelect, pinned }: { p: SoilParcel; selected: string | null; onSelect: (p: SoilParcel) => void; pinned?: boolean }) {
  const active = parcelKey(p) === selected
  return (
    <li>
      <button type="button" data-parcel-key={parcelKey(p)} aria-current={active ? 'true' : undefined} onClick={() => onSelect(p)}
        // 넓은 화면 목록은 따로 스크롤되므로 고른 필지가 목록 안에서 보이게(좁은 화면은 화면 전체가 움직여 하지 않음)
        ref={active ? (el) => { if (el && window.matchMedia('(min-width: 768px)').matches) el.scrollIntoView({ block: 'nearest' }) } : undefined}
        className={cn('grid min-h-14 w-full grid-cols-[minmax(0,1fr)_auto_16px] items-center gap-x-3 rounded-lg px-2.5 py-1.5 text-left', active ? 'bg-primary text-primary-foreground' : 'hover:bg-muted')}>
        <span className="min-w-0">
          <span className="flex items-center gap-1.5 truncate text-subheading leading-snug tabular-nums">
            {p.lot}{pinned ? <Sprout aria-label="내 농장 필지" className={cn('size-3.5', active ? 'text-primary-foreground/80' : 'text-success')} /> : null}
          </span>
          <span className={cn('block text-label font-normal leading-snug tabular-nums', active ? 'text-primary-foreground/75' : 'text-muted-foreground')}>{formatSoilExamDate(p.exam_day)}</span>
        </span>
        <span className={cn('text-label', active ? 'text-primary-foreground/90' : 'text-subtle')}>{p.exam_type || '–'}</span>
        <ChevronRight aria-hidden="true" className={cn('size-4', active ? 'text-primary-foreground/70' : 'text-muted-foreground')} />
      </button>
    </li>
  )
}

/** 필지 목록 — 지번 입력으로 좁힘, 내 농장에 담은 필지는 맨 위에 따로. 목록 칸: 지번 · 검정일 · 토지이용 */
export function ParcelList({ parcels, query, setQuery, selected, onSelect, head, pinned, split }: {
  parcels: SoilParcel[]
  query: string
  setQuery: (v: string) => void
  selected: string | null
  onSelect: (p: SoilParcel) => void
  head: ReactNode
  pinned: string[]
  split: boolean
}) {
  const { exact, list: found } = findLots(parcels, query)
  const pinnedRows = !query && pinned.length ? parcels.filter((p) => pinned.includes(p.lot)) : []
  const list = pinnedRows.length ? found.filter((p) => !pinnedRows.includes(p)) : found
  const near = query && !found.length ? nearLots(parcels, query) : []
  return (
    <nav aria-label="필지 목록" className="flex min-h-0 flex-col">
      {head}
      <div className="mt-2"><LotInput value={query} onChange={setQuery} /></div>
      {pinnedRows.length ? (
        <>
          <p className="mt-3 text-label text-foreground">내 농장 필지 <span className="font-normal text-muted-foreground">{pinnedRows.length}곳</span></p>
          <ul className="mt-1">{pinnedRows.map((p) => <ParcelRow key={parcelKey(p)} p={p} selected={selected} onSelect={onSelect} pinned />)}</ul>
        </>
      ) : null}
      {query && !found.length ? (
        <div className="mt-4" role="status">
          <p className="text-subheading text-foreground">‘{query}’ 필지의 검정 기록이 없습니다</p>
          <p className="mt-1 text-body text-muted-foreground">검정을 받지 않은 필지이거나 지번이 다를 수 있습니다. 부번(‑ 뒤 숫자)을 빼고 찾아 보세요.</p>
          {near.length ? (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <span className="text-label text-muted-foreground">가까운 지번</span>
              {near.map((p) => <button key={p.lot} type="button" onClick={() => setQuery(p.lot)} className="h-10 rounded-lg border border-border px-3 text-label text-foreground hover:bg-muted">{p.lot}</button>)}
            </div>
          ) : null}
        </div>
      ) : (
        <>
          <p className="mt-3 text-label font-normal text-muted-foreground">
            {query ? (exact.length ? `‘${query}’ 필지${found.length > exact.length ? ` · 비슷한 지번 ${found.length - exact.length}곳` : ''}` : `‘${query}’가 들어간 지번 ${found.length}곳`) : `${pinnedRows.length ? '이 리의 다른 필지' : '검정받은 필지'} ${list.length}곳 · 지번 순`}
          </p>
          <ul className={cn('mt-1', split && 'overflow-y-auto overscroll-contain pr-1 [scrollbar-width:thin]', split && (pinnedRows.length ? 'max-h-[calc(100dvh-470px)]' : 'max-h-[calc(100dvh-340px)]'))}>
            {list.map((p) => <ParcelRow key={parcelKey(p)} p={p} selected={selected} onSelect={onSelect} pinned={pinned.includes(p.lot)} />)}
          </ul>
        </>
      )}
    </nav>
  )
}

/** 고른 필지 — 머리(지번·토지이용·검정일·벗어난 항목) → 최신 검정값 → [과거 이력 | ORFA 점수 | 지역 평균] 펼침 */
export function ParcelDetail({ parcel, summary, regionLabel, onBack, action }: { parcel: SoilParcel; summary: SoilScoreSummary | null; regionLabel: string; onBack?: () => void; action?: ReactNode }) {
  const [tab, setTab] = useState<'history' | 'score' | 'region' | null>(null)
  const panelId = useId()
  useEffect(() => { setTab(null) }, [parcel.lot, parcel.exam_type])
  const off = offRangeMetrics(parcel)
  const basis = soilRangeBasisLabel(parcel.exam_type)
  const opts = [
    { key: 'history' as const, label: '과거 이력', hint: parcel.soil_field_history_count ? `${parcel.soil_field_history_count}회` : '없음' },
    { key: 'score' as const, label: 'ORFA 점수', hint: formatSoilOverallScore(parcel.overall_score) },
    ...(summary ? [{ key: 'region' as const, label: '지역 평균', hint: `${summary.avg_score}점` }] : []),
  ]
  return (
    <article aria-label={`${parcel.lot} 토양검정 결과`}>
      {onBack ? <button type="button" data-soil-back onClick={onBack} className="-ml-2 mb-2 inline-flex h-11 items-center gap-0.5 rounded-lg pr-2 text-label text-muted-foreground hover:bg-muted"><ChevronLeft className="size-5" aria-hidden="true" />필지 목록</button> : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <p className="text-label font-normal text-muted-foreground">{regionLabel}</p>
        {action ? <div className="ml-auto">{action}</div> : null}
      </div>
      <h2 className="flex flex-wrap items-baseline gap-x-3">
        <span className="text-title text-foreground tabular-nums max-md:text-[1.5rem]">{parcel.lot}</span>
        <span className="text-body font-normal text-subtle">{parcel.exam_type || '–'} · 검정 {formatSoilExamDate(parcel.exam_day)}</span>
      </h2>
      <p className="mt-1 text-body text-foreground">
        {off.length ? <>{basis} 적정 범위를 벗어난 항목 <b className="text-caution">{off.map((m) => `${metricName(m)} ${m.statusLabel}`).join(' · ')}</b></> : soilAllClearText(makeSoilFieldCoreMetrics(parcel), basis)}
      </p>
      <h3 className="mb-2 mt-6 text-subheading text-foreground">최신 검정값</h3>
      <MetricTable item={parcel} />
      <div className="mt-8 border-t border-border pt-4">
        {/* 눌러서 펴고 다시 눌러 접는 보기 전환(DESIGN '보기 전환') — 탭(tablist)이 아니라 눌림 단추 묶음 */}
        <div role="group" aria-label="더 보기" className="flex flex-wrap gap-2">
          {opts.map((o) => (
            <button key={o.key} type="button" aria-pressed={tab === o.key} aria-controls={tab ? panelId : undefined} onClick={() => setTab(tab === o.key ? null : o.key)}
              className={cn('inline-flex h-11 items-center gap-2 rounded-lg border px-3 text-label', tab === o.key ? 'border-primary bg-primary text-primary-foreground' : 'border-border text-foreground hover:bg-muted')}>
              {o.label}<span className={cn('font-normal', tab === o.key ? 'text-primary-foreground/80' : 'text-muted-foreground')}>{o.hint}</span>
            </button>
          ))}
        </div>
        {tab ? (
          <div className="mt-4" id={panelId}>
            {tab === 'history' ? (parcel.soil_field_history_count ? <HistoryTable parcel={parcel} /> : <p className="text-body text-muted-foreground">이 필지는 과거 검정 기록이 없습니다.</p>) : null}
            {tab === 'score' ? <ScoreBlock parcel={parcel} /> : null}
            {tab === 'region' && summary ? <div className="rounded-xl bg-muted/60 p-4"><RegionAverage summary={summary} parcel={parcel} regionLabel={regionLabel} /></div> : null}
          </div>
        ) : null}
      </div>
    </article>
  )
}

/** 사이드바 농장 줄 — 담아 둔 필지 칩(지금 농장이면 토지이용·벗어난 항목 수까지) */
export function FarmLots({ lots, parcels, current, hint, onPickLot }: { lots: string[]; parcels: SoilParcel[] | null; current: boolean; hint?: string; onPickLot: (lot: string) => void }) {
  if (hint) return <p className="text-label font-normal text-muted-foreground">{hint}</p>
  if (!lots.length) return <p className="text-label font-normal text-muted-foreground">저장한 필지 없음{current ? ' · 필지를 열어 저장' : ''}</p>
  return (
    <ul className="flex flex-wrap gap-1.5">
      {lots.map((lot) => {
        const parcel = current && parcels ? parcels.find((p) => p.lot === lot) : null
        const off = parcel ? offRangeMetrics(parcel).length : 0
        return (
          <li key={lot}>
            <button type="button" onClick={() => onPickLot(lot)} className="inline-flex h-10 items-center gap-1 rounded-md bg-background px-2 text-label text-foreground ring-1 ring-border hover:bg-muted">
              <span className="tabular-nums">{lot}</span>
              {parcel ? <span className="font-normal text-muted-foreground">{parcel.exam_type}</span> : null}
              {off ? <span className="font-normal text-caution">· {off}개 벗어남</span> : null}
            </button>
          </li>
        )
      })}
    </ul>
  )
}
