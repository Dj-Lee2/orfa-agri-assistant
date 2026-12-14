import { useMemo, useRef, useState, type FormEvent } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ArrowLeft, CloudSun, FlaskConical, LineChart, MapPin, Shovel, Sprout } from 'lucide-react'
import { Action, DatePicker, EmptyState, PageFrame, SourceNote, StatusBadge } from '../system'
import { useFarms } from '../farm/use-farms'
import { usePrescription } from '@/components/dashboard/fertilizer/use-fertilizer-flow'
import { DEFAULT_FLOW_SETTINGS } from '@/lib/fertilizer-flow'
import { WORK_TYPES, appendDiaryRecord, readDiaryRecords, type FarmDiaryRecord } from '@/lib/diary-records'
import {
  degree, diaryForParcel, dotDate, findParcel, matchPriceItems, parsePriceText, priceSummary, seriesKey, shortDate, wonText,
  type ParcelCrop, type ParcelRef, type PriceSeriesRef,
} from '@/lib/parcel-dashboard'
import { makeSoilFieldCoreMetrics, soilRangeBasisLabel } from '@/lib/soil-field-display'
import { buildTimeline, dayTempRange, makeWorkCards, nextHours, sprayRunText, SPRAY_WINDOW_LABEL } from '@/lib/weather-timeline'
import { advisoryTone, daySky, skyName } from '@/lib/weather-display'
import { soilAllClearText, soilValueText, type SoilParcel } from '@/lib/soil-parcels'
import type { WeatherAll } from '@/types/dashboard'
import type { PriceDailyItem, PriceTrendItem } from '@/api/dashboard/price'
import { kstTodayIso } from '@/lib/kst-date'
import { cn } from '@/lib/utils'
import { CropPickerDialog, KpiTile, Panel, PanelEmpty, PriceLineChart } from './parts'
import { soilParcelFor, useFarmWarnings, useFarmWeather, useParcelCrops, usePriceDaily, usePriceEco, usePriceTrend, useRegionSoil, type Loadable } from './use-parcel-data'

/**
 * 필지 대시보드(2026-11 형님 지시) — 판매자 관리 화면처럼 맨 위 숫자 칸 넷(날씨·방제·토양·시세) → 위젯 칸
 * (시세 추이 · 영농 일지 쓰기 / 기상 · 토양 검정 · 비료 처방). 작물을 등록하면 비료 처방과 시세가 그 작물로 바뀐다.
 * 계산은 각 화면과 같은 함수(기상 판단 makeWorkCards · 토양 makeSoilFieldCoreMetrics · 비료 usePrescription)를 그대로 쓴다.
 */
export default function ParcelDashboardPage() {
  const { farmId = '', lot = '' } = useParams()
  const farms = useFarms()
  const parcel = findParcel(farms.farms, farmId, lot)
  if (!parcel) {
    return (
      <PageFrame title="필지 대시보드" width="wide">
        <BackLink />
        <EmptyState title="이 필지를 찾을 수 없습니다">내 필지 목록에서 다시 골라 주세요.</EmptyState>
      </PageFrame>
    )
  }
  return <ParcelDashboard key={parcel.key} parcel={parcel} />
}

function BackLink() {
  return (
    <Link to="/farm" className="orfa-press mb-3 inline-flex h-9 items-center gap-1.5 rounded-lg px-2 -ml-2 text-label text-muted-foreground hover:bg-muted hover:text-foreground max-md:h-11">
      <ArrowLeft aria-hidden="true" className="size-4" />내 필지
    </Link>
  )
}

function ParcelDashboard({ parcel }: { parcel: ParcelRef }) {
  const { crops, setCrop } = useParcelCrops()
  const crop = crops[parcel.key] ?? null
  const [picking, setPicking] = useState(false)
  const weather = useFarmWeather(parcel.farm.weather)
  const soil = useRegionSoil(parcel.farm.soil)
  const soilItem = soil.status === 'ok' ? soilParcelFor(soil.data, parcel.lot) : null
  const daily = usePriceDaily()
  const matches = useMemo(() => (crop && daily.status === 'ok' ? dedupeSeries(matchPriceItems(crop.name, daily.data)) : []), [crop, daily])
  const priceRef: PriceSeriesRef | null = crop
    ? (crop.price && matches.some((m) => seriesKey(m) === seriesKey(crop.price!)) ? crop.price : matches[0] ?? null)
    : null
  const trend = usePriceTrend(priceRef)
  const priceItem = priceRef ? matches.find((m) => seriesKey(m) === seriesKey(priceRef)) ?? null : null
  const summary = trend.status === 'ok' && trend.data ? priceSummary(trend.data.points) : null
  const fallbackPrice = priceItem ? parsePriceText(priceItem.price_latest) : null

  // 기상 화면과 같은 판단: 특보를 함께 넘기고, 방제 카드는 앞으로 24시간 시간표와 맞춘다
  const warnings = useFarmWarnings(parcel.farm.weather)
  const activeWarnings = warnings.status === 'ok' ? warnings.data.active : null
  const { cards, sprayTimes } = useMemo(() => {
    if (weather.status !== 'ok') return { cards: [], sprayTimes: '' }
    const next = nextHours(buildTimeline(weather.data), weather.data, 24)
    return { cards: makeWorkCards(weather.data, activeWarnings, next), sprayTimes: sprayRunText(next, 'ok') }
  }, [weather, activeWarnings])
  const spray = cards.find((c) => c.title === '방제 적합도')
  const now = weather.status === 'ok' ? weather.data.hourly.items?.[0] : null
  const metrics = soilItem ? makeSoilFieldCoreMetrics(soilItem) : []
  const ph = metrics.find((m) => m.key === 'acid')
  const off = metrics.filter((m) => m.status !== 'optimal' && m.value !== '-')

  const pickCrop = (next: ParcelCrop) => { setCrop(parcel.key, next); setPicking(false) }
  const cropButton = (
    <Action variant={crop ? 'secondary' : 'primary'} onClick={() => setPicking(true)}>
      <Sprout aria-hidden="true" />{crop ? `${crop.name} · 바꾸기` : '작물 등록'}
    </Action>
  )

  return (
    <PageFrame title={`${parcel.label} 필지 대시보드`} width="wide">
      <BackLink />
      <header className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-label text-muted-foreground"><MapPin aria-hidden="true" className="size-4" />{parcel.farm.label} {parcel.lot}</p>
          <p className="mt-1 flex flex-wrap items-center gap-2">
            <span className="text-title text-foreground">{parcel.label}</span>
            {soilItem ? <StatusBadge tone="neutral">{soilItem.exam_type}</StatusBadge> : null}
            {crop ? <StatusBadge tone="info">{crop.name}</StatusBadge> : null}
          </p>
        </div>
        {cropButton}
      </header>

      <div className="mb-4 grid grid-cols-4 gap-3 max-lg:grid-cols-2">
        <KpiTile
          icon={<CloudSun />}
          label="지금 날씨"
          value={weather.status === 'loading' ? '…' : now ? degree(now.temp) : '—'}
          muted={!now}
          sub={now ? skyName(now.sky, now.pty) : weather.status === 'loading' ? '불러오는 중' : '날씨를 받지 못했습니다'}
        />
        <KpiTile
          icon={<Shovel />}
          label="오늘 방제"
          value={spray ? spray.label : weather.status === 'loading' ? '…' : '—'}
          muted={!spray}
          sub={spray?.label === SPRAY_WINDOW_LABEL && sprayTimes ? `방제 가능 시간 ${sprayTimes} · 약제 라벨의 강우 전후 제한 확인` : spray?.description}
          subTone={spray?.tone === 'risk' ? 'caution' : undefined}
        />
        <KpiTile
          icon={<FlaskConical />}
          label="토양 적정 범위"
          value={soil.status === 'loading' ? '…' : !soilItem || metrics.every((m) => m.status === 'no_data') ? '자료 없음' : off.length ? `${off.length}개 벗어남` : '모두 적정'}
          muted={!soilItem}
          sub={soilItem ? `${ph && ph.value !== '-' ? `pH ${soilValueText(soilItem.acid)} ${ph.statusLabel}` : ''}${soilItem.year ? ` · ${soilItem.year}년 검정` : ''}` : soil.status === 'loading' ? '불러오는 중' : '이 지번의 검정 기록이 없습니다'}
        />
        <KpiTile
          icon={<LineChart />}
          label={priceItem ? `${priceItem.name} 시세` : '내 작물 시세'}
          value={!crop ? '작물 미등록' : summary ? wonText(summary.latest) : fallbackPrice ? wonText(fallbackPrice) : daily.status === 'loading' || trend.status === 'loading' ? '…' : '—'}
          unit={priceItem && (summary || fallbackPrice) ? `/ ${priceItem.unit}` : undefined}
          muted={!crop || (!summary && !fallbackPrice)}
          sub={summary?.changePct != null
            ? `1주 전보다 ${summary.changePct > 0 ? '▲' : summary.changePct < 0 ? '▼' : ''}${Math.abs(summary.changePct)}%`
            : !crop ? '작물을 등록하면 시세가 나옵니다' : matches.length || daily.status === 'loading' ? undefined : '시세 조사 품목이 아닙니다'}
          subTone={summary?.changePct ? (summary.changePct > 0 ? 'up' : 'down') : undefined}
        />
      </div>

      <div className="grid grid-cols-12 gap-3 max-lg:grid-cols-1 [&>*]:max-lg:col-span-1">
        <PricePanel className="col-span-8" crop={crop} matches={matches} priceRef={priceRef} trend={trend} daily={daily} onPickCrop={() => setPicking(true)}
          onPickSeries={(ref) => crop && setCrop(parcel.key, { ...crop, price: ref })} />
        <DiaryPanel className="col-span-4" parcel={parcel} cropName={crop?.name ?? ''} weatherNote={now ? `${skyName(now.sky, now.pty)} ${degree(now.temp)}` : ''} />
        <WeatherPanel className="col-span-4" weather={weather} cards={cards} />
        <SoilPanel className="col-span-4" soil={soil} item={soilItem} metrics={metrics} off={off.length} />
        <FertilizerPanel className="col-span-4" crop={crop} item={soilItem} onPickCrop={() => setPicking(true)} />
      </div>

      <SourceNote className="mt-6">
        기상 기상청 단기예보 · 토양 농촌진흥청 흙토람 토양검정 · 비료 국립농업과학원 비료사용처방 · 시세 KAMIS 서울 소매 평균(일별)·친환경 주간 평균
      </SourceNote>
      <CropPickerDialog open={picking} onOpenChange={setPicking} current={crop} onPick={pickCrop} />
    </PageFrame>
  )
}

type DailyMatch = PriceDailyItem

function dedupeSeries(items: DailyMatch[]) {
  const seen = new Set<string>()
  return items.filter((item) => (seen.has(seriesKey(item)) ? false : (seen.add(seriesKey(item)), true)))
}

function PricePanel({ className, crop, matches, priceRef, trend, daily, onPickCrop, onPickSeries }: {
  className?: string
  crop: ParcelCrop | null
  matches: DailyMatch[]
  priceRef: PriceSeriesRef | null
  trend: Loadable<PriceTrendItem | null>
  daily: Loadable<unknown>
  onPickCrop: () => void
  onPickSeries: (ref: PriceSeriesRef) => void
}) {
  const eco = usePriceEco()
  const ecoMatches = crop && eco.status === 'ok' ? matchPriceItems(crop.name, eco.data).slice(0, 4) : []
  const select = matches.length > 1 && priceRef ? (
    <label className="flex items-center gap-2 text-label text-muted-foreground">
      <span className="sr-only">시세 품목</span>
      <select
        value={seriesKey(priceRef)}
        onChange={(event) => {
          const next = matches.find((m) => seriesKey(m) === event.target.value)
          if (next) onPickSeries({ item_code: next.item_code, kind_code: next.kind_code, rank_code: next.rank_code })
        }}
        className="orfa-control h-9 max-w-64 rounded-lg border border-border bg-background pl-3 pr-8 text-label text-foreground max-md:h-11"
      >
        {matches.map((m) => <option key={seriesKey(m)} value={seriesKey(m)}>{m.kind} · {m.rank}</option>)}
      </select>
    </label>
  ) : null
  return (
    <Panel className={className} title="내 작물 시세" label="내 작물 시세" aside={select}>
      {!crop ? (
        <PanelEmpty action={<Action variant="secondary" onClick={onPickCrop}><Sprout aria-hidden="true" />작물 등록</Action>}>작물을 등록하면 최근 90일 시세와 친환경 가격이 여기에 나옵니다.</PanelEmpty>
      ) : daily.status === 'loading' || trend.status === 'loading' ? (
        <PanelEmpty>시세를 불러오는 중…</PanelEmpty>
      ) : !matches.length ? (
        <PanelEmpty>‘{crop.name}’은(는) KAMIS 시세 조사 품목이 아닙니다.</PanelEmpty>
      ) : trend.status === 'ok' && trend.data ? (
        <PriceLineChart points={trend.data.points} unit={trend.data.unit} />
      ) : (
        <PanelEmpty>이 품목의 기간 시세를 받지 못했습니다.</PanelEmpty>
      )}
      {ecoMatches.length ? (
        <div className="mt-4 border-t border-border pt-3">
          <p className="mb-2 text-label text-muted-foreground">친환경 주간 평균가</p>
          <ul className="grid grid-cols-2 gap-x-6 gap-y-2 max-md:grid-cols-1">
            {ecoMatches.map((item) => {
              const s = priceSummary(item.points)
              return (
                <li key={`${item.item_code}|${item.kind_code}|${item.grade_code}`} className="flex min-w-0 items-baseline justify-between gap-3 text-body">
                  <span className="min-w-0 truncate"><span className="text-foreground">{item.grade}</span> <span className="text-label text-muted-foreground">{item.kind} {item.unit}</span></span>
                  <span className="shrink-0 tabular-nums text-foreground">
                    {s ? wonText(s.latest) : item.price_avg}
                    {s?.changePct != null && s.changePct !== 0 ? (
                      <span className={cn('ml-1.5 text-label', s.changePct > 0 ? 'text-[var(--orfa-price-up)]' : 'text-[var(--orfa-price-down)]')}>
                        {s.changePct > 0 ? '▲' : '▼'}{Math.abs(s.changePct)}%
                      </span>
                    ) : null}
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
    </Panel>
  )
}

function DiaryPanel({ className, parcel, cropName, weatherNote }: { className?: string; parcel: ParcelRef; cropName: string; weatherNote: string }) {
  const [records, setRecords] = useState<FarmDiaryRecord[]>(() => diaryForParcel(readDiaryRecords(), parcel.label))
  const [date, setDate] = useState(() => kstTodayIso())
  const [workType, setWorkType] = useState<string>(WORK_TYPES[0])
  const [content, setContent] = useState('')
  const [message, setMessage] = useState('')
  // 빈 작업 내용으로 '기록'을 누르면 칸을 빨갛게 하고 초점을 옮긴 뒤 문구를 칸에 잇는다(회색 한 줄 안내만으로는 놓쳤다)
  const [contentMissing, setContentMissing] = useState(false)
  const contentRef = useRef<HTMLTextAreaElement>(null)
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!content.trim()) {
      setContentMissing(true)
      setMessage('')
      contentRef.current?.focus()
      return
    }
    const saved = appendDiaryRecord({
      workDate: date, crop: cropName || '작물 미정', fieldRegion: parcel.label, workType, workContent: content.trim(),
      materials: '', weatherNote, memo: '', photoMemo: '',
    })
    if (!saved) { setMessage('이 기기에 저장하지 못했습니다.'); return }
    setRecords(diaryForParcel(readDiaryRecords(), parcel.label))
    setContent('')
    setMessage('일지에 적었습니다.')
  }
  return (
    <Panel className={className} title="영농 일지" label="영농 일지 쓰기">
      <form onSubmit={submit} className="grid gap-2.5">
        <div className="grid grid-cols-2 gap-2">
          <DatePicker id="parcel-diary-date" label="날짜" value={date} onChange={setDate} className="w-full min-w-0" />
          <label className="min-w-0">
            <span className="sr-only">작업 종류</span>
            <select value={workType} onChange={(event) => setWorkType(event.target.value)} className="orfa-control h-11 w-full rounded-lg border border-border bg-background px-3 text-body text-foreground">
              {WORK_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
        </div>
        <label>
          <span className="sr-only">작업 내용</span>
          <textarea
            value={content}
            ref={contentRef}
            onChange={(event) => { setContent(event.target.value); setMessage(''); if (event.target.value.trim()) setContentMissing(false) }}
            rows={2}
            placeholder="오늘 한 일 (예: 웃거름 20kg 줌)"
            aria-required="true"
            aria-invalid={contentMissing || undefined}
            aria-describedby={contentMissing ? 'parcel-diary-content-error' : undefined}
            className={cn('orfa-control w-full resize-none rounded-lg border border-border bg-background px-3 py-2 text-body text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring', contentMissing && 'border-danger!')}
          />
        </label>
        <div className="flex items-center justify-between gap-2">
          {contentMissing
            ? <p id="parcel-diary-content-error" className="min-w-0 text-label text-danger">작업 내용을 적어 주세요.</p>
            : <p role="status" className="min-w-0 truncate text-label text-muted-foreground">{message}</p>}
          <Action type="submit" variant="secondary">기록</Action>
        </div>
      </form>
      <div className="mt-3 border-t border-border pt-3">
        <p className="mb-1.5 text-label text-muted-foreground">이 필지 기록 {records.length}건</p>
        {records.length ? (
          <ul className="divide-y divide-border">
            {records.slice(0, 4).map((r) => (
              <li key={r.id} className="flex min-w-0 gap-3 py-1.5 text-body">
                <span className="w-16 shrink-0 text-label text-muted-foreground tabular-nums">{shortDate(r.workDate)}</span>
                <span className="min-w-0 truncate"><span className="text-label text-muted-foreground">{r.workType}</span> <span className="text-foreground">{r.workContent}</span></span>
              </li>
            ))}
          </ul>
        ) : <p className="text-label text-muted-foreground">아직 기록이 없습니다.</p>}
      </div>
    </Panel>
  )
}

function WeatherPanel({ className, weather, cards }: { className?: string; weather: Loadable<WeatherAll>; cards: ReturnType<typeof makeWorkCards> }) {
  if (weather.status !== 'ok') {
    return <Panel className={className} title="기상"><PanelEmpty>{weather.status === 'loading' ? '날씨를 불러오는 중…' : '이 농장의 날씨를 받지 못했습니다.'}</PanelEmpty></Panel>
  }
  const days = weather.data.daily.days.slice(0, 4)
  return (
    <Panel className={className} title="기상" aside={<span className="text-label text-muted-foreground">{weather.data.label}</span>}>
      <ul className="divide-y divide-border">
        {cards.slice(0, 3).map((card) => (
          <li key={card.title} className="flex items-center justify-between gap-3 py-1.5 text-body">
            <span className="min-w-0 truncate text-foreground">{card.title.replace(' 적합도', '')}</span>
            <StatusBadge tone={advisoryTone(card.tone)}>{card.label}</StatusBadge>
          </li>
        ))}
      </ul>
      <div className="mt-3 grid grid-cols-4 gap-2 border-t border-border pt-3 text-center">
        {days.map((day) => { const range = dayTempRange(weather.data, day); return (
          <div key={day.date} className="min-w-0">
            <p className="text-label text-muted-foreground">{shortDate(day.date)}</p>
            <p className="mt-0.5 truncate text-label text-foreground">{daySky(day, weather.data.hourly.items)}</p>
            <p className="text-body tabular-nums text-foreground">{degree(range.max)}<span className="text-label text-muted-foreground"> / {degree(range.min)}</span></p>
            <p className="text-label tabular-nums text-muted-foreground">비 {day.pop_max ?? '–'}%</p>
          </div>
        ) })}
      </div>
    </Panel>
  )
}

function SoilPanel({ className, soil, item, metrics, off }: { className?: string; soil: Loadable<SoilParcel[]>; item: SoilParcel | null; metrics: ReturnType<typeof makeSoilFieldCoreMetrics>; off: number }) {
  return (
    <Panel
      className={className}
      title="토양 검정"
      aside={item ? <span className="text-label text-muted-foreground">{item.exam_day ? dotDate(item.exam_day) : item.year} 검정</span> : null}
    >
      {soil.status === 'loading' ? <PanelEmpty>토양 검정을 불러오는 중…</PanelEmpty>
        : !item ? <PanelEmpty>이 지번의 토양 검정 기록이 없습니다.</PanelEmpty>
        : (
          <>
            <p className="mb-2 text-label text-muted-foreground">{off ? `${soilRangeBasisLabel(item.exam_type)} 적정 범위를 벗어난 항목 ${off}개` : soilAllClearText(metrics, soilRangeBasisLabel(item.exam_type))}</p>
            <ul className="divide-y divide-border">
              {metrics.map((m) => (
                <li key={m.key} className="flex items-center justify-between gap-3 py-1.5 text-body">
                  <span className="min-w-0 truncate text-foreground">{m.label}</span>
                  <span className="flex shrink-0 items-center gap-2">
                    <span className="tabular-nums text-foreground">{soilValueText(item[m.key])}{m.unit ? ` ${m.unit}` : ''}</span>
                    <StatusBadge tone={m.status === 'optimal' ? 'neutral' : 'info'}>{m.statusLabel}</StatusBadge>
                  </span>
                </li>
              ))}
            </ul>
          </>
        )}
    </Panel>
  )
}

function FertilizerPanel({ className, crop, item, onPickCrop }: { className?: string; crop: ParcelCrop | null; item: SoilParcel | null; onPickCrop: () => void }) {
  const a = DEFAULT_FLOW_SETTINGS.animix
  const params = useMemo(() => (crop && item?.pnu_code ? {
    pnuCode: item.pnu_code, cropCode: crop.code, riceQltCode: '1',
    animixRatioCattl: a.cattl, animixRatioPig: a.pig, animixRatioChick: a.chick, animixRatioSawdust: a.sawdust,
  } : null), [crop, item, a.cattl, a.pig, a.chick, a.sawdust])
  const rx = usePrescription(params)
  return (
    <Panel className={className} title="비료 처방" aside={rx.status === 'ok' ? <span className="text-label text-muted-foreground">kg/10a</span> : null}>
      {!crop ? <PanelEmpty action={<Action variant="secondary" onClick={onPickCrop}><Sprout aria-hidden="true" />작물 등록</Action>}>작물을 등록하면 이 필지 토양에 맞춘 처방이 나옵니다.</PanelEmpty>
        : !item?.pnu_code ? <PanelEmpty>토양 검정 기록이 있어야 처방이 나옵니다.</PanelEmpty>
        : rx.status === 'loading' || rx.status === 'idle' ? <PanelEmpty>처방을 받는 중…</PanelEmpty>
        : rx.status === 'unsupported' ? <PanelEmpty>{rx.message}</PanelEmpty>
        : rx.status === 'error' ? <PanelEmpty action={<Action variant="secondary" onClick={rx.retry}>다시 받기</Action>}>{rx.message}</PanelEmpty>
        : (
          <>
            <table className="w-full text-body">
              <caption className="sr-only">{crop.name} 성분량(kg/10a)</caption>
              <thead>
                <tr className="text-label text-muted-foreground">
                  <th scope="col" className="py-1 text-left font-medium">성분</th>
                  <th scope="col" className="py-1 text-right font-medium">밑거름</th>
                  <th scope="col" className="py-1 text-right font-medium">웃거름</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {([['질소', rx.item.pre_n, rx.item.post_n], ['인산', rx.item.pre_p, rx.item.post_p], ['칼리', rx.item.pre_k, rx.item.post_k]] as const).map(([name, pre, post]) => (
                  <tr key={name}>
                    <th scope="row" className="py-1.5 text-left font-normal text-foreground">{name}</th>
                    <td className="py-1.5 text-right text-foreground">{pre}</td>
                    <td className="py-1.5 text-right text-foreground">{post}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="mt-3 border-t border-border pt-3 text-label text-muted-foreground">
              퇴비(가축분 혼합) <span className="text-body tabular-nums text-foreground">{Number(rx.item.compost_mix || 0).toLocaleString('ko-KR')}kg</span> / 10a
            </p>
          </>
        )}
    </Panel>
  )
}
