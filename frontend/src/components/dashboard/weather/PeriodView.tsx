// 기간 그래프(연구용) — 고른 지점·기간의 일별 기온·강수량을 한 그래프로 보고 그림(PNG)·자료(CSV)로 받는다.
// 지점은 내 농장 시군구 기준: 농진청 농업기상(시군구 안)을 먼저, 기상청 ASOS(가까운 3곳 + 전체)와 전국 평균(기상청 62개 지점)을 고를 수 있다.
// 그래프 항목은 체크 상자로 넣고 뺀다. 적산온도·누적 강수량은 켜면 아래 칸에 그린다(PNG·CSV에도 반영).
import { useEffect, useMemo, useState } from 'react'
import { Download, ImageDown } from 'lucide-react'
import { fetchPeriod, fetchPeriodStations } from '@/api/dashboard'
import { Action, DatePicker, EmptyState, ErrorState, FilterPills, SegmentedControl } from '@/components/system'
import { Skeleton } from '@/components/farm/FarmRail'
import type { FarmWeatherRegion } from '@/lib/farm-store'
import {
  aggregate,
  daysBetween,
  defaultUnit,
  alignPrevYear,
  cleanBase,
  fileStem,
  GDD_BASE_MAX,
  GDD_BASE_MIN,
  GDD_BASES,
  prevYearDate,
  MAX_PERIOD_DAYS,
  quickRanges,
  summarize,
  toCsv,
  UNIT_LABEL,
  type GddBase,
  type PeriodResult,
  type PeriodStation,
  type PeriodStations,
  type PeriodUnit,
  type NormalsWindow,
  NORMALS_WINDOW_LABEL,
  hasNormalMean,
} from '@/lib/weather-period'
import { cumOn, downloadBlob, legendItems, renderPng, SERIES_LABEL, SERIES_TOKEN, type ChartView, type SeriesKey, type SeriesOn } from '@/lib/weather-period-chart'
import { useIsMobile } from '@/lib/use-mobile-breakpoint'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { clsx as cn } from 'clsx'
import PeriodChart from './PeriodChart'

type Load =
  | { status: 'idle' | 'loading' }
  | { status: 'ok'; data: PeriodResult }
  | { status: 'error'; message: string }

const stationKey = (s: PeriodStation) => `${s.source}:${s.id}`
const MAIN_SERIES: SeriesKey[] = ['rain', 'tmax', 'tavg', 'tmin', 'normal', 'normalAvg']
const CUM_SERIES: SeriesKey[] = ['gdd', 'rainCum', 'prev']

/** 체크 상자 옆 작은 표시(그래프의 막대·선 모양과 같게) */
function Stat({ label, value, unit, hint }: { label: string; value: string; unit?: string; hint?: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-label text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-subheading text-foreground tabular-nums">
        {value}
        {unit ? <span className="ml-0.5 text-label font-normal text-muted-foreground">{unit}</span> : null}
      </dd>
      {hint ? <dd className="text-label font-normal text-muted-foreground">{hint}</dd> : null}
    </div>
  )
}

const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`

export default function PeriodView({ region }: { region: FarmWeatherRegion }) {
  const mobile = useIsMobile()
  const ranges = useMemo(() => quickRanges(new Date()).filter((r) => r.start <= r.end), [])
  const [stations, setStations] = useState<PeriodStations | null>(null)
  const [station, setStation] = useState('')
  const [start, setStart] = useState(ranges.find((r) => r.id === 'this-year')?.start ?? ranges[0].start)
  const [end, setEnd] = useState(ranges.find((r) => r.id === 'this-year')?.end ?? ranges[0].end)
  const [unit, setUnit] = useState<PeriodUnit | null>(null)
  const [on, setOn] = useState<SeriesOn>({ rain: true, tmax: true, tavg: true, tmin: true, normal: false, normalAvg: false, gdd: false, rainCum: false, prev: false })
  const [base, setBase] = useState<GddBase>(10)
  const [baseMode, setBaseMode] = useState<'preset' | 'custom'>('preset')
  const [baseText, setBaseText] = useState('10')
  const [prevLoad, setPrevLoad] = useState<Load>({ status: 'idle' })
  const [load, setLoad] = useState<Load>({ status: 'idle' })
  const [saving, setSaving] = useState(false)
  const [reload, setReload] = useState(0)
  const [chartView, setChartView] = useState<ChartView>('temp')
  const [normalsWindow, setNormalsWindow] = useState<NormalsWindow>('wmo')
  const [pngMono, setPngMono] = useState(false)

  useEffect(() => {
    let alive = true
    setStations(null)
    fetchPeriodStations({ sido: region.sido, sigungu: region.sigungu })
      .then((s) => {
        if (!alive) return
        setStations(s)
        const first = s.agri[0] ?? s.asos[0]
        setStation(first ? stationKey(first) : '')
      })
      .catch(() => alive && setStations({ agri: [], asos: [], national: [], asos_all: [] }))
    return () => { alive = false }
  }, [region.sido, region.sigungu])

  const span = daysBetween(start, end)
  const rangeProblem = !start || !end ? '시작·끝 날짜를 고르세요.' : span <= 0 ? '시작 날짜가 끝 날짜보다 늦습니다.' : span > MAX_PERIOD_DAYS ? '한 번에 3년까지 조회할 수 있습니다.' : ''

  useEffect(() => {
    if (!station || rangeProblem) return
    let alive = true
    const [source, id] = station.split(':') as ['agri' | 'asos', string]
    setLoad({ status: 'loading' })
    const timer = window.setTimeout(() => {
      fetchPeriod({ source, station: id, start, end, sido: region.sido, sigungu: region.sigungu, normals: normalsWindow })
        .then((r) => alive && setLoad(r.status === 'ok' ? { status: 'ok', data: r } : { status: 'error', message: r.message }))
        .catch(() => alive && setLoad({ status: 'error', message: '관측 자료를 불러오지 못했습니다. 잠시 뒤 다시 조회해 주세요.' }))
    }, 250)
    return () => { alive = false; window.clearTimeout(timer) }
  }, [station, start, end, rangeProblem, region.sido, region.sigungu, reload, normalsWindow])

  const data = load.status === 'ok' ? load.data : null
  const prevStart = data ? prevYearDate(data.start) : ''
  const prevEnd = data ? prevYearDate(data.end) : ''

  // 작년 같은 기간 — 켰을 때만 같은 지점의 한 해 전 자료를 따로 받는다(서버가 하루 동안 기억해 다시 켜도 빠르다)
  useEffect(() => {
    if (!on.prev || !data) return
    let alive = true
    const [source, id] = station.split(':') as ['agri' | 'asos', string]
    setPrevLoad({ status: 'loading' })
    fetchPeriod({ source, station: id, start: prevStart, end: prevEnd, sido: region.sido, sigungu: region.sigungu })
      .then((r) => alive && setPrevLoad(r.status === 'ok' ? { status: 'ok', data: r } : { status: 'error', message: r.message }))
      .catch(() => alive && setPrevLoad({ status: 'error', message: '작년 자료를 불러오지 못했습니다.' }))
    return () => { alive = false }
  }, [on.prev, data, station, prevStart, prevEnd, region.sido, region.sigungu])

  const prevData = on.prev && prevLoad.status === 'ok' && prevLoad.data.start === prevStart ? prevLoad.data : null
  const prevAligned = useMemo(() => (data && prevData ? alignPrevYear(data.days, prevData.days) : null), [data, prevData])
  const activeUnit = unit ?? defaultUnit(data ? data.days.length : span)
  const buckets = useMemo(() => (data ? aggregate(data.days, activeUnit, data.normals, base, prevAligned) : []), [data, activeUnit, base, prevAligned])
  const summary = useMemo(() => (data ? summarize(data.days, data.normals, base) : null), [data, base])
  const prevSummary = useMemo(() => (prevAligned ? summarize(prevAligned, null, base) : null), [prevAligned, base])
  const normalMean = hasNormalMean(data?.normals)
  const seriesOn: SeriesOn = { ...on, normal: on.normal && Boolean(data?.normals), normalAvg: on.normalAvg && normalMean, prev: Boolean(prevAligned) }
  const prevNote = on.prev ? (prevLoad.status === 'loading' ? ' (불러오는 중)' : prevLoad.status === 'error' ? ` (${prevLoad.message})` : '') : ''
  const versus = (v: number | null | undefined, u: string) => (prevSummary && v != null ? ` · 작년 ${v.toLocaleString('ko-KR')}${u}` : '')
  const applyBase = (text: string) => {
    setBaseText(text)
    const n = cleanBase(text)
    if (n != null) setBase(n)
  }
  const mainSeries = MAIN_SERIES.filter((k) => (k !== 'normal' || data?.normals) && (k !== 'normalAvg' || normalMean))
  const legend = [...mainSeries, ...CUM_SERIES]
  const toggle = (key: SeriesKey) => setOn((cur) => ({ ...cur, [key]: !cur[key] }))
  // 평년 평균이 없는 지점은 '평년 편차' 보기를 내지 않는다
  const view: ChartView = chartView === 'anomaly' && normalMean ? 'anomaly' : 'temp'
  const chartLegend = legendItems(seriesOn, { base, prevYear: prevStart.slice(0, 4), view, normalPeriod: data?.normals?.period })
  // 평년 편차 보기에서는 기온 선·띠 항목을 쓰지 않으므로 체크 상자에서 뺀다
  const TEMP_KEYS: SeriesKey[] = ['tmax', 'tavg', 'tmin', 'normal', 'normalAvg']
  const boxes = view === 'anomaly' ? legend.filter((k) => !TEMP_KEYS.includes(k)) : legend
  const national = station.startsWith('national:')

  const quick = ranges.find((r) => r.start === start && r.end === end)?.id ?? 'custom'
  const nearAsos = new Set((stations?.asos ?? []).map((s) => s.id))

  const savePng = async () => {
    if (!data) return
    setSaving(true)
    try {
      const css = getComputedStyle(document.documentElement)
      const color = (t: string) => css.getPropertyValue(t).trim() || 'black'
      const colors = {
        rain: color(SERIES_TOKEN.rain), tmax: color(SERIES_TOKEN.tmax), tavg: color(SERIES_TOKEN.tavg), tmin: color(SERIES_TOKEN.tmin),
        normal: color(SERIES_TOKEN.normal), normalAvg: color(SERIES_TOKEN.normalAvg), gdd: color(SERIES_TOKEN.gdd), rainCum: color(SERIES_TOKEN.rainCum), prev: color(SERIES_TOKEN.prev),
        ink: color('--orfa-ink'), muted: color('--orfa-muted'), line: color('--orfa-line'),
      }
      const blob = await renderPng(
        buckets,
        activeUnit,
        seriesOn,
        {
          legend: chartLegend,
          gddLabel: `적산온도 (℃·일, 기준 ${base}℃)`,
        },
        colors,
        getComputedStyle(document.body).fontFamily,
        { view, mono: pngMono, scale: 2 },
      )
      downloadBlob(blob, `${fileStem(data)}${view === 'anomaly' ? '_평년편차' : ''}${pngMono ? '_흑백' : ''}.png`)
    } finally {
      setSaving(false)
    }
  }
  const saveCsv = () => {
    if (!data) return
    downloadBlob(new Blob([toCsv(data, buckets, activeUnit, base, prevAligned ? { start: prevStart, end: prevEnd, days: prevAligned } : null)], { type: 'text/csv;charset=utf-8' }), `${fileStem(data)}_${UNIT_LABEL[activeUnit].replace(/\(.*\)/, '')}.csv`)
  }

  if (stations && !stations.agri.length && !stations.asos_all.length) {
    return <EmptyState className="mt-6" title="관측 지점을 찾지 못했습니다">이 농장 지역에 맞는 관측 지점 목록을 불러오지 못했습니다.</EmptyState>
  }

  return (
    <section aria-label="기간 그래프" className="mt-5">
      <div className="grid max-w-[46rem] grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 gap-y-3 max-md:grid-cols-2">
        <div className="grid min-w-0 content-start max-md:col-span-2">
          <label htmlFor="period-station" className="text-label text-muted-foreground">관측 지점</label>
          {stations ? (
            <select
              id="period-station"
              value={station}
              onChange={(e) => setStation(e.target.value)}
              className="orfa-control mt-1.5 h-11 w-full min-w-0 cursor-pointer rounded-lg border border-border bg-background px-3 text-body"
            >
              {stations.agri.length ? (
                <optgroup label="농진청 농업기상(시군구 안)">
                  {stations.agri.map((s) => <option key={stationKey(s)} value={stationKey(s)}>{s.name}</option>)}
                </optgroup>
              ) : null}
              {stations.asos.length ? (
                <optgroup label="기상청 관측소(가까운 곳)">
                  {stations.asos.map((s, i) => <option key={stationKey(s)} value={stationKey(s)}>{s.name}{i === 0 ? ' (가장 가까움)' : ''}</option>)}
                </optgroup>
              ) : null}
              {stations.national?.length ? (
                <optgroup label="전국">
                  {stations.national.map((s) => <option key={stationKey(s)} value={stationKey(s)}>{s.name}</option>)}
                </optgroup>
              ) : null}
              <optgroup label="기상청 관측소(전체)">
                {stations.asos_all.filter((s) => !nearAsos.has(s.id)).map((s) => <option key={`all-${s.id}`} value={stationKey(s)}>{s.name}</option>)}
              </optgroup>
            </select>
          ) : <Skeleton className="mt-1.5 h-11 w-full" />}
        </div>
        <div className="grid min-w-0 content-start">
          <label htmlFor="period-start" className="text-label text-muted-foreground">시작</label>
          <DatePicker id="period-start" label="시작" value={start} onChange={setStart} minYear={1973} maxYear={new Date().getFullYear()} className="mt-1.5 w-full min-w-0" />
        </div>
        <div className="grid min-w-0 content-start">
          <label htmlFor="period-end" className="text-label text-muted-foreground">끝</label>
          <DatePicker id="period-end" label="끝" value={end} onChange={setEnd} minYear={1973} maxYear={new Date().getFullYear()} className="mt-1.5 w-full min-w-0" />
        </div>
      </div>
      <FilterPills
        className="mt-3"
        label="빠른 기간"
        value={quick}
        onChange={(id) => {
          const r = ranges.find((x) => x.id === id)
          if (r) { setStart(r.start); setEnd(r.end); setUnit(null) }
        }}
        options={ranges.map((r) => ({ value: r.id, label: r.label }))}
      />

      {rangeProblem ? <p role="alert" className="mt-4 text-body text-danger">{rangeProblem}</p> : null}
      {!rangeProblem && (load.status === 'loading' || load.status === 'idle') ? (
        <div role="status" aria-label="관측 자료를 불러오는 중" className="mt-6 space-y-4">
          {national ? <p className="text-label text-muted-foreground">전국 62개 지점 자료를 모으는 중입니다. 처음 조회는 20초쯤 걸립니다.</p> : null}
          <div className="grid grid-cols-4 gap-6 max-md:grid-cols-2">{[0, 1, 2, 3].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-4 w-20" /><Skeleton className="h-7 w-24" /></div>)}</div>
          <Skeleton className="h-72 w-full" />
        </div>
      ) : null}
      {!rangeProblem && load.status === 'error' ? (
        <ErrorState className="mt-6" title="관측 자료를 불러오지 못했습니다" action={<Action className="max-md:h-11" onClick={() => setReload((n) => n + 1)}>다시 불러오기</Action>}>
          {load.message}
        </ErrorState>
      ) : null}

      {!rangeProblem && data && summary ? (
        <>
          <dl className={cn('mt-5 grid gap-x-6 gap-y-4 border-y border-border py-4 max-md:grid-cols-2', seriesOn.gdd ? 'grid-cols-5' : 'grid-cols-4')}>
            <Stat label="총강수량" value={summary.rainTotal == null ? '–' : String(summary.rainTotal)} unit="mm" hint={`비 온 날 ${national && data.days.some((d) => d.wet != null) ? '평균 ' : ''}${summary.rainDays}일${summary.rainMax ? ` · 최다 ${summary.rainMax.value}mm(${md(summary.rainMax.date)})` : ''}${versus(prevSummary?.rainTotal, 'mm')}`} />
            <Stat label="평균 기온" value={summary.tavg == null ? '–' : String(summary.tavg)} unit="℃" hint={[summary.normalDiff == null ? '' : `${normalsWindow === 'recent30' ? '최근 30년 ' : ''}평년보다 ${summary.normalDiff > 0 ? '+' : ''}${summary.normalDiff}℃`, versus(prevSummary?.tavg, '℃').replace(/^ · /, '')].filter(Boolean).join(' · ') || undefined} />
            <Stat label="최고 기온" value={summary.tmax ? String(summary.tmax.value) : '–'} unit="℃" hint={summary.tmax ? md(summary.tmax.date) : undefined} />
            <Stat label="최저 기온" value={summary.tmin ? String(summary.tmin.value) : '–'} unit="℃" hint={summary.tmin ? md(summary.tmin.date) : undefined} />
            {seriesOn.gdd ? (
              <Stat label="적산온도" value={summary.gdd == null ? '–' : summary.gdd.toLocaleString('ko-KR')} unit="℃·일" hint={`날마다 (평균기온 − 기준 ${base}℃)를 더한 값${summary.gddMissing ? ` · 결측 ${summary.gddMissing}일 뺌` : ''}${versus(prevSummary?.gdd, '')}`} />
            ) : null}
          </dl>

          <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
            <SegmentedControl
              className="max-md:[&>button]:h-11"
              label="묶는 단위"
              value={activeUnit}
              onChange={(u) => setUnit(u)}
              options={(['day', 'dekad', 'month'] as PeriodUnit[]).map((u) => ({ value: u, label: UNIT_LABEL[u] }))}
            />
            {(data.normals_windows?.length ?? 1) > 1 || normalsWindow !== 'wmo' ? (
              <select
                aria-label="평년 기간"
                value={normalsWindow}
                onChange={(e) => setNormalsWindow(e.target.value as NormalsWindow)}
                className="orfa-control h-10 cursor-pointer rounded-lg border border-border bg-background px-2 text-label max-md:h-11"
              >
                {(Object.keys(NORMALS_WINDOW_LABEL) as NormalsWindow[]).map((w) => <option key={w} value={w}>평년 {NORMALS_WINDOW_LABEL[w]}</option>)}
              </select>
            ) : null}
            {normalMean ? (
              <SegmentedControl
                className="max-md:[&>button]:h-11"
                label="그래프 보기"
                value={view}
                onChange={(v) => setChartView(v)}
                options={[{ value: 'temp', label: '기온' }, { value: 'anomaly', label: '평년 편차' }]}
              />
            ) : null}
            <div className="ml-auto flex flex-wrap gap-2 max-md:ml-0">
              <select
                aria-label="받을 그림 색"
                value={pngMono ? 'mono' : 'color'}
                onChange={(e) => setPngMono(e.target.value === 'mono')}
                className="orfa-control h-10 cursor-pointer rounded-lg border border-border bg-background px-2 text-label max-md:h-11"
              >
                <option value="color">컬러</option>
                <option value="mono">흑백</option>
              </select>
              <Action className="max-md:h-11" onClick={savePng} disabled={saving}><ImageDown aria-hidden="true" />그림(PNG)</Action>
              <Action className="max-md:h-11" onClick={saveCsv}><Download aria-hidden="true" />자료(CSV)</Action>
            </div>
          </div>

          <figure className="m-0 mt-4">
            <fieldset className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1">
              <legend className="sr-only">그래프에 넣을 항목</legend>
              {boxes.map((key) => (
                <span key={key} className="inline-flex items-center gap-2">
                  <label className="inline-flex min-h-8 cursor-pointer select-none items-center gap-2 text-label text-foreground max-md:min-h-11">
                    <input type="checkbox" className="orfa-check" checked={seriesOn[key]} disabled={(key === 'normal' && !data.normals) || (key === 'normalAvg' && !normalMean)} onChange={() => toggle(key)} />
                    {key === 'normal' && data.normals ? `평년 최고·최저(${data.normals.period})` : key === 'normalAvg' && data.normals ? `평년 기온(${data.normals.period})` : key === 'prev' ? `작년(${prevStart.slice(0, 4)}) 같은 기간` : SERIES_LABEL[key]}
                  </label>
                  {key === 'prev' && prevNote ? <span role="status" className="text-label font-normal text-muted-foreground">{prevNote.trim()}</span> : null}
                  {key === 'gdd' && seriesOn.gdd ? (
                    <>
                      <select
                        aria-label="적산온도 기준온도"
                        value={baseMode === 'custom' ? 'custom' : String(base)}
                        onChange={(e) => {
                          if (e.target.value === 'custom') { setBaseMode('custom'); setBaseText(String(base)) }
                          else { setBaseMode('preset'); setBase(Number(e.target.value)) }
                        }}
                        className="h-8 cursor-pointer rounded-md border border-border bg-background px-1.5 text-label max-md:h-10"
                      >
                        {GDD_BASES.map((b) => <option key={b} value={String(b)}>기준 {b}℃</option>)}
                        <option value="custom">직접 입력</option>
                      </select>
                      {baseMode === 'custom' ? (
                        <span className="inline-flex items-center gap-1 text-label">
                          <input
                            type="number"
                            inputMode="decimal"
                            aria-label={`적산온도 기준온도 직접 입력(${GDD_BASE_MIN}~${GDD_BASE_MAX}℃)`}
                            min={GDD_BASE_MIN}
                            max={GDD_BASE_MAX}
                            step={0.5}
                            value={baseText}
                            onChange={(e) => applyBase(e.target.value)}
                            onBlur={() => setBaseText(String(base))}
                            className="h-8 w-[4.5rem] rounded-md border border-border bg-background px-2 text-label tabular-nums max-md:h-10"
                          />
                          ℃
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </span>
              ))}
            </fieldset>
            <figcaption className="sr-only">
              {data.station.name} {data.start}부터 {data.end}까지 {UNIT_LABEL[activeUnit]} 단위 기온과 강수량. 총강수량 {summary.rainTotal ?? '결측'}mm, 평균 기온 {summary.tavg ?? '결측'}℃.{seriesOn.gdd ? ` 적산온도(기준 ${base}℃) ${summary.gdd ?? '결측'}℃·일.` : ''}
            </figcaption>
            <PeriodChart buckets={buckets} unit={activeUnit} on={seriesOn} height={mobile ? 260 : 340} base={base} legend={chartLegend} view={view} />
          </figure>

          <p className="mt-4 text-label font-normal text-muted-foreground">
            자료: {data.source_label}{data.station.source === 'national' ? (data.station.station_count && data.station.station_count < 62 ? `(응답 ${data.station.station_count}곳)` : '') : ` · ${data.station.name}`}{data.station.source === 'asos' ? `(지점 ${data.station.id})` : ''}
            {summary.observed < summary.total ? ` · 관측 없는 날 ${summary.total - summary.observed}일` : ''}
            {(seriesOn.normal || seriesOn.normalAvg) && data.normals ? ` · 평년: 기상청 ${data.normals.station} ${data.normals.period}` : ''}
            {cumOn(seriesOn) ? ` · 적산온도·누적 강수량은 ${data.start}부터 더한 값${seriesOn.gdd ? `(일평균 기온 − ${base}℃, 0 아래는 0)` : ''}` : ''}
            {seriesOn.prev ? ` · 점선 = 작년 같은 기간(${prevStart}~${prevEnd}, 같은 지점)` : ''}
          </p>
        </>
      ) : null}
    </section>
  )
}
