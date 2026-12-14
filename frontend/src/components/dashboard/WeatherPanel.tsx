// 기상 조회 — 오른쪽 '내 농장'에서 고른 농장의 앞으로 24시간 비·바람과 시간대별 변화.
// 다른 곳은 '내 농장'에 추가해서 본다(2026-10-03 위쪽 지역 바꾸기 줄 삭제 — 다른 화면과 시작 높이를 맞춤).
// 순서: 농장 이름 → 특보 → 앞으로 24시간 요약 → [앞으로 24시간 | 오늘 | 내일 …] 시간대별 비·바람 + 작업 판단 → 보조(10일 예보 | 지난 7일 관측) → 출처.
import { lazy, Suspense, useState } from 'react'
import { Sprout } from 'lucide-react'
import type { WeatherAll } from '@/types/dashboard'
import { weatherLabel, type FarmWeatherRegion } from '@/lib/farm-store'
import { baseTimeLabel } from '@/lib/weather-display'
import { formatNumber, PREFERRED_SPRAY_WIND_MAX_MS } from '@/lib/weather-advisory-rules'
import { advisoryShortTitle as shortTitle, daySlots, rainHeadline, shortDays } from '@/lib/weather-timeline'
import { Action, EmptyState, ErrorState, SegmentedControl } from '@/components/system'
import { FarmRail, FarmRailLayout, RegionSearch, Skeleton } from '@/components/farm/FarmRail'
import { useElementWidth, useFarmRail, useFarms, type Farm } from '@/components/farm/use-farms'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { cn } from '@/lib/utils'
import { useWeather, type WeatherView } from './weather/use-weather'
import { DaySummary, DayTabs, HourList, JudgementPanel, Next24Summary, OutlookList, type HourMode } from './weather/WeatherParts'
import AgriObservation from './weather/AgriObservation'
import ForecastAreaChoice from './weather/ForecastAreaChoice'
import WeatherSourceNote from './weather/WeatherSourceNote'
import WeatherWarningBanner from './weather/WeatherWarningBanner'

// 내 농장이 하나도 없을 때 바로 보여 줄 기본 지역(농장을 추가하면 그 농장으로 바뀐다)
const DEFAULT_WEATHER_REGION: FarmWeatherRegion = { sido: '전북특별자치도', sigungu: '완주군', dong: '이서면', ri: '', forecastArea: '' }

// 기간 그래프(연구용)는 고를 때만 불러온다
const PeriodView = lazy(() => import('./weather/PeriodView'))

function resolutionNote(data: WeatherAll) {
  if (data.resolved_from_multiple && data.forecast_area) return `여러 예보구역에 걸친 지역입니다. 선택한 ${data.forecast_area} 기준 예보를 보여드립니다.`
  if (data.is_representative) return '법정주소와 기상청 예보구역이 달라 가까운 대표 지점 기준 예보를 보여드립니다.'
  return ''
}

/** 사이드바 농장 줄 — 그 농장의 앞으로 24시간 비·최대 바람(본문과 같은 응답을 함께 씀) */
function FarmWeatherLine({ farm }: { farm: Farm }) {
  const result = useWeather(farm.weather)
  if (!farm.weather) return <p className="text-label font-normal text-muted-foreground">{farm.resolved ? '기상 지역을 찾지 못했습니다' : '기상 지역 찾는 중…'}</p>
  if (result.status === 'loading') return <Skeleton className="h-4 w-40" />
  if (result.status !== 'ok') return <p className="text-label font-normal text-muted-foreground">{result.status === 'choose' ? '예보 기준 위치를 골라 주세요' : '예보를 불러오지 못했습니다'}</p>
  const sum = result.view.next24
  const wet = (sum.rain24Measurement.valueMm ?? 0) > 0 || (sum.popMax ?? 0) >= 60
  const windy = (sum.windMax ?? 0) > PREFERRED_SPRAY_WIND_MAX_MS
  const risk = result.view.cards.filter((c) => c.tone === 'risk')
  return (
    <div className="text-label tabular-nums">
      <p>
        <span className="font-normal text-muted-foreground">24시간 비 </span><span className={wet ? 'font-semibold text-rain' : 'text-foreground'}>{rainHeadline(sum)}</span>
        <span className="font-normal text-muted-foreground"> · 최대 바람 </span><span className={windy ? 'font-semibold text-danger' : 'text-foreground'}>{formatNumber(sum.windMax, 'm/s')}</span>
      </p>
      {risk.length ? <p className="mt-0.5 font-normal text-danger">{risk.map((c) => `${shortTitle(c)} ${c.label}`).join(' · ')}</p> : null}
    </div>
  )
}

function WeatherDetail({ view, wide }: { view: WeatherView; wide: boolean }) {
  const [mode, setMode] = useState<HourMode>('next')
  const [secondary, setSecondary] = useState<'outlook' | 'past'>('outlook')
  const day = mode === 'next' ? null : shortDays(view.data).find((d) => d.date === mode) ?? null
  const slots = day ? daySlots(view.data, day) : view.next
  const note = resolutionNote(view.data)
  return (
    <>
      <p className="mt-1 text-label font-normal text-muted-foreground">
        {baseTimeLabel(view.data.daily?.base_date, view.data.daily?.base_time)} 단기예보 · {baseTimeLabel(view.data.now?.base_date, view.data.now?.base_time)} 실황{note ? ` · ${note}` : ''}
      </p>
      <Next24Summary view={view} />
      <div className="mt-5"><DayTabs data={view.data} value={mode} onChange={setMode} /></div>
      <div className={cn('mt-5 grid gap-x-10 gap-y-8', wide && 'grid-cols-[minmax(0,1fr)_280px]')}>
        {/* 좁을 때는 결론(작업 판단)을 시간대별 표보다 먼저 — "지금 방제해도 되나"가 표 24줄 아래로 밀리지 않게 */}
        <div className={cn('min-w-0', !wide && 'order-2')}>
          {day ? <div className="mb-5"><DaySummary data={view.data} day={day} slots={slots} /></div> : null}
          <h2 className="mb-2 text-subheading text-foreground">
            시간대별 비·바람 <span className="font-normal text-muted-foreground">· {day ? (day.extended ? '단기예보 · 3시간 간격' : '단기예보 · 1시간 간격') : '지금부터 24시간'}</span>
          </h2>
          <HourList slots={slots} />
        </div>
        <aside className={cn(wide ? 'sticky top-4 self-start border-l border-border pl-8' : 'order-1 border-b border-border pb-6')}>
          <JudgementPanel key={mode} view={view} day={day} />
        </aside>
      </div>
      <section aria-label="보조 정보" className="mt-10 rounded-xl bg-muted/50 p-5 max-md:-mx-4 max-md:rounded-none max-md:p-4">
        <SegmentedControl className="max-md:[&>button]:h-11" label="보조 정보" value={secondary} onChange={setSecondary} options={[{ value: 'outlook', label: '10일 예보' }, { value: 'past', label: '지난 7일 관측' }]} />
        <div className="mt-4">{secondary === 'outlook' ? <OutlookList data={view.data} /> : <AgriObservation agri={view.data.agri} />}</div>
      </section>
      <WeatherSourceNote data={view.data} />
    </>
  )
}

export default function WeatherPanel() {
  const farms = useFarms()
  const rail = useFarmRail()
  const current = farms.active
  const isDefault = farms.farms.length === 0
  const region = current?.weather ?? (isDefault ? DEFAULT_WEATHER_REGION : null)
  const result = useWeather(region)
  const [bodyRef, bodyWidth] = useElementWidth<HTMLDivElement>()
  const [view, setView] = useState<'forecast' | 'period'>('forecast')
  // 지역을 골라 내 농장에 담았다는 것을 한 번 알린다(말없이 농장이 생기지 않게)
  const [added, setAdded] = useState('')
  const addRegion = (r: FarmWeatherRegion) => { farms.add({ weather: r }); setAdded(weatherLabel(r).split(' ').slice(-2).join(' ')) }
  const wide = bodyWidth >= 860
  const docked = rail.open && rail.docked

  const pickFarm = (farm: Farm) => { farms.setActive(farm.id); rail.closeIfSheet() }
  const chooseArea = (area: string) => {
    if (!region || !current) return
    const next = { ...region, forecastArea: area }
    farms.setWeather(current.id, next)
  }
  const title = current?.name ?? (isDefault ? `${DEFAULT_WEATHER_REGION.sigungu} ${DEFAULT_WEATHER_REGION.dong}` : '')
  // 내 농장이 옆에 붙어 있지 않을 때(휴대폰·접힘)만 여는 단추 — 따로 줄을 두지 않고 농장 이름 줄 오른쪽에
  const railButton = docked ? null : (
    <Action className="ml-auto max-md:h-11" variant="secondary" onClick={() => rail.setOpen(true)} aria-label={`내 농장 열기, ${farms.farms.length}곳`}>
      <Sprout aria-hidden="true" />{farms.farms.length ? `내 농장 ${farms.farms.length}` : '내 농장 추가'}
    </Action>
  )

  return (
    <FarmRailLayout
      api={rail}
      empty={farms.farms.length === 0}
      rail={<FarmRail farms={farms} page="weather" currentId={current?.id ?? null} onPick={pickFarm} onClose={() => rail.setOpen(false)} extra={(farm) => <FarmWeatherLine farm={farm} />} />}
    >
      <div ref={bodyRef} className="pb-4">
        {!region ? (
          <section aria-labelledby="weather-first" className="max-w-xl">
            {farms.farms.length && railButton ? <div className="mb-4 flex">{railButton}</div> : null}
            <h2 id="weather-first" className="text-title text-foreground">내 농장을 추가하세요</h2>
            <p className="mt-2 text-body text-muted-foreground">농장이 있는 리를 추가하면 다음부터 열자마자 그곳의 앞으로 24시간 비·바람을 보여 드립니다. 여러 곳이면 오른쪽 ‘내 농장’에서 한눈에 비교됩니다.</p>
            <RegionSearch<FarmWeatherRegion> kind="weather" size="lg" autoFocus className="mt-6" id="weather-region-search" placeholder="농장이 있는 리 (예: 봉황면 철천리)" onPick={addRegion} />
          </section>
        ) : (
          <>
            {isDefault ? (
              <section aria-labelledby="weather-pick" className="mb-5 rounded-xl border border-border bg-card p-4 max-md:p-3">
                <h2 id="weather-pick" className="text-subheading text-foreground">내 지역 날씨 보기</h2>
                <p className="mt-1 text-label font-normal text-muted-foreground">농장이 있는 리를 고르면 다음부터 그곳 날씨로 열립니다. 아래는 예시 지역입니다.</p>
                <RegionSearch<FarmWeatherRegion> kind="weather" size="lg" className="mt-3" id="weather-region-pick" placeholder="리 이름 (예: 철천리)" onPick={addRegion} />
              </section>
            ) : null}
            {added ? (
              <p role="status" className="mb-3 flex flex-wrap items-center gap-x-2 rounded-lg bg-muted px-3 py-2 text-label text-foreground">
                내 농장에 담았습니다: ‘{added}’. ‘내 농장’에서 이름을 바꾸거나 뺄 수 있습니다.
                <button type="button" onClick={() => setAdded('')} className="ml-auto min-h-9 rounded-md px-2 text-muted-foreground hover:bg-background max-md:min-h-11">닫기</button>
              </p>
            ) : null}
            <header className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <h2 className="text-title text-foreground max-md:text-[1.375rem]">{title}</h2>
              <span className="text-label font-normal text-muted-foreground">{isDefault ? '예시 지역' : weatherLabel(region).split(' ').slice(1).join(' ')}</span>
              {railButton}
            </header>
            <SegmentedControl className="mt-3 max-md:[&>button]:h-11" label="보기" value={view} onChange={setView} options={[{ value: 'forecast', label: '예보' }, { value: 'period', label: '기간 그래프' }]} />
            {view === 'period' ? (
              <Suspense fallback={<Skeleton className="mt-6 h-72 w-full" />}>
                <PeriodView key={`${region.sido}|${region.sigungu}`} region={region} />
              </Suspense>
            ) : null}
            {view === 'forecast' && result.status === 'ok' ? <div className="mt-3 empty:hidden"><WeatherWarningBanner warnings={result.view.warnings} regionName={title} /></div> : null}
            {view === 'forecast' && result.status === 'loading' ? (
              <div role="status" aria-label="기상 자료를 불러오는 중" className="mt-6 space-y-6">
                <div className="grid grid-cols-3 gap-8 max-sm:grid-cols-2">{[0, 1, 2].map((i) => <div key={i} className="space-y-2"><Skeleton className="h-4 w-20" /><Skeleton className="h-9 w-28" /><Skeleton className="h-4 w-32" /></div>)}</div>
                <Skeleton className="h-48 w-full" />
                <p className="text-label text-muted-foreground">{title} 예보를 불러오는 중입니다</p>
              </div>
            ) : null}
            {view === 'forecast' && result.status === 'error' ? (
              <ErrorState className="mt-6" title="기상 자료를 불러오지 못했습니다" action={<Action className="max-md:h-11" variant="primary" onClick={result.retry}>다시 불러오기</Action>}>
                기상청 응답이 늦거나 끊겼습니다. 지역은 그대로 두었으니 잠시 뒤 다시 불러오세요.
              </ErrorState>
            ) : null}
            {view === 'forecast' && result.status === 'empty' ? (
              <EmptyState className="mt-6" title="이 지역 예보가 아직 들어오지 않았습니다" action={<Action className="max-md:h-11" onClick={result.retry}>다시 불러오기</Action>}>
                기상청이 새 예보를 내는 시각(2·5·8·11·14·17·20·23시 10분 뒤)에는 잠시 비어 있을 수 있습니다.
              </EmptyState>
            ) : null}
            {view === 'forecast' && result.status === 'choose' ? <div className="mt-6"><ForecastAreaChoice regionName={weatherLabel(region)} areas={result.data.forecast_areas ?? []} onChoose={chooseArea} /></div> : null}
            {view === 'forecast' && result.status === 'ok' ? <WeatherDetail key={`${weatherLabel(region)}|${region.forecastArea}`} view={result.view} wide={wide} /> : null}
          </>
        )}
      </div>
    </FarmRailLayout>
  )
}
