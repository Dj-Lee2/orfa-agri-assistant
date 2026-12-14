import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { fetchCalendarCropsCached, fetchCalendarSchedule, peekCalendarCrops } from '@/api/dashboard/calendar'
import { readLastValue, writeLastValue } from '@/lib/last-value'
import type { CalendarMode } from '@/types/calendar'
import type {
  CalendarCrop,
  CalendarCropsResponse,
  CalendarItem,
  CalendarScheduleResponse,
} from '@/types/calendar'
import {
  buildFieldOccupancySentence,
  formatCalendarDate,
  formatCalendarRange,
  formatDepth,
  todayIso,
} from '@/lib/calendar-format'
import { useIsMobile } from '@/lib/use-mobile-breakpoint'
import { BADGE_LABEL } from '@/lib/calendar-badge-copy'
import LoadingSpinner from '../../common/LoadingSpinner'
import { CalendarBadge } from './CalendarBadge'
import CalendarTimeline from './CalendarTimeline'
import CalendarMethodDialog from './CalendarMethodDialog'
import CalendarThisYearCard from './CalendarThisYearCard'
import CalendarScheduleTable from './CalendarScheduleTable'
import CalendarTodayCard from './CalendarTodayCard'
import CalendarWaterSection from './CalendarWaterSection'
import CalendarRegionSelect, { type CalendarRegionPick } from './CalendarRegionSelect'
import CalendarRegionCompare from './CalendarRegionCompare'
import { DatePicker, EmptyState, ErrorState, LoadingState, PageFrame, SegmentedControl, SourceNote } from '../../system'
import { INPUT_CARD_CLASS } from '../input-card'
import { cn } from '@/lib/utils'
import { useFarms } from '../../farm/use-farms'
import { calendarRegionFromFarm, readCalendarLast, writeCalendarLast } from '@/lib/calendar-memory'

// 작기 캘린더 — docs/03 화면 + BRIEF 2단계(지역 반영 + [지역 바꿔보기] 반증 패널).
// 제1 원칙: 이 화면은 심는 날을 정해주지 않는다. 심는 날은 사용자가 넣는 값이고,
// 화면은 그 날 이후의 순서·간격과 "이 값이 무엇을 따라 움직이는가"만 보여준다.
// - 날짜 프리필 금지 · 지역 미선택이 기본값(자동선택 금지) · 읍면동 4단 미노출(§4-3)
// - 지역은 기온에만 반영, ○(offset) 항목은 지역을 바꿔도 그대로 (반증 패널이 클릭으로 증명)

// 지역 반영이 꺼져 있을 때(킬스위치·산출물 부재)만 노출하는 안내 — 2026-08-13 오너 간결화 기조
const REGION_DISABLED_TEXT = '지역 사용 안 함 — 전국 대표 평년 곡선 하나로 계산합니다'

type ScheduleState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'ready'; data: CalendarScheduleResponse }

/** 출처 한 줄 — 다른 기능 화면처럼 맨 아래. 기온 자료와 계산 방법 창. */
function CalendarSource({ weatherLabel, periodText, withMethod, thisYear }: { weatherLabel: string; periodText: string; withMethod: boolean; thisYear: boolean }) {
  return (
    <SourceNote>
      기온 자료: {thisYear ? `실측·예보 + ${weatherLabel}` : weatherLabel}
      {withMethod ? <> · <CalendarMethodDialog periodText={periodText} thisYear={thisYear} /></> : null}
    </SourceNote>
  )
}

/** 범례 — 따로 카드를 두지 않고 작업 일정 머리 오른쪽에 한 줄 */
function Legend({ weatherLabel }: { weatherLabel: string }) {
  return (
    <div aria-label="범례" role="group" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label font-normal text-subtle">
      {(['gdd', 'offset', 'input'] as const).map((basis) => (
        <CalendarBadge key={basis} basis={basis} weatherLabel={weatherLabel}>
          <span className="ml-0.5">{BADGE_LABEL[basis]}</span>
        </CalendarBadge>
      ))}
    </div>
  )
}

/** 결과 카드 한 모양 — 입력 카드와 같은 모서리·선·여백 */
const CARD = 'rounded-xl border border-border bg-card p-5 max-md:p-4'
// 심는 날을 끄는 동안 마우스가 이만큼 멈추면 그 자리의 날짜로 일정을 계산한다(움직이는 중엔 계산 안 함)
const DRAG_SETTLE_MS = 400

// 지역 적용 시 상시 캡션(§4-3) — 실측 관측소·거리만 짧게(설명 문장은 2026-11 형님 지시로 뺌).
function RegionCaption({ data, pending = false }: { data: CalendarScheduleResponse | null; pending?: boolean }) {
  const region = data?.meta.region
  if ((region?.applied && region.station_name) || pending) {
    const km = region?.distance_km ?? 0
    return (
      <p className="min-w-0 flex-1 text-label font-normal leading-relaxed text-muted-foreground">
        가까운 관측소 <b className="font-semibold text-foreground">{region?.station_name ?? '찾는 중'}</b>{region?.station_name ? ` · 약 ${km}km` : ''}
      </p>
    )
  }
  return null
}

/** 지난번 그 지역 계산 결과의 관측소·기간(이 기기) — 새로고침 때 결과가 오기 전 안내 문장을 같은 길이로 채운다 */
function cachedRegionMeta(code?: string): CalendarScheduleResponse | null {
  if (!code) return null
  const isMeta = (value: unknown): value is CalendarScheduleResponse =>
    Boolean(value && typeof value === 'object' && (value as CalendarScheduleResponse).meta?.region?.code === code)
  return readLastValue(`calendar.regionMeta.${code}`, isMeta) ?? null
}

/** '최근 15년(2011–2025)' / '30년(1991–2020)' — 응답의 period 로 쓴다(창이 바뀌어도 글이 거짓이 안 되게). */
function periodLabel(data: CalendarScheduleResponse | null): string {
  const w = data?.meta.weather
  if (!w) return '평년'
  const [a, b] = w.period.split('-')
  const years = Number(b) - Number(a) + 1
  const span = a && b ? `(${a}–${b})` : ''
  return w.window === 'wmo30' || years >= 30 ? `30년${span}` : `최근 ${years}년${span}`
}

function growthEvents(data: CalendarScheduleResponse): CalendarItem[] {
  return data.events.filter((event) => event.type !== 'growth_range')
}

export default function CalendarPage() {
  const isMobile = useIsMobile()
  const [searchParams, setSearchParams] = useSearchParams()
  const [cropsResponse, setCropsResponse] = useState<CalendarCropsResponse | null | undefined>(() => peekCalendarCrops())
  // 주소에 없으면 이 기기에서 마지막으로 본 작물·심는 날로 시작(새로고침해도 입력이 사라지지 않게, 2026-11)
  const [cropKey, setCropKey] = useState(() => searchParams.get('crop') ?? (searchParams.toString() ? '' : readCalendarLast().crop))
  const [startDate, setStartDate] = useState(() => searchParams.get('start') ?? (searchParams.toString() ? '' : readCalendarLast().start))
  // 드래그 중 핀·입력 필드가 따라가는 날짜. 일정 계산(startDate)은 마우스가 멈췄을 때만 반영한다.
  const [previewDate, setPreviewDate] = useState<string | null>(null)
  const dragSettleRef = useRef<number | null>(null)
  // 지역: 미선택이 기본값. URL 에 region 코드가 있으면 딥링크로만 복원(자동선택 아님).
  // 주소에 없고 내 농장이 있으면 지금 농장의 시군구로 미리 채운다(기상·토양·비료와 같은 농장 — 지우면 전국).
  const farms = useFarms()
  const farmRegion = useMemo(() => calendarRegionFromFarm(farms.active), [farms.active])
  const [region, setRegion] = useState<CalendarRegionPick | null>(() => {
    const code = searchParams.get('region')
    if (code) return { code, sido: '', sigungu: '' }
    return searchParams.toString() ? null : farmRegion
  })
  const [regionSido, setRegionSido] = useState(() => (searchParams.get('region') || searchParams.toString() ? '' : farmRegion?.sido ?? ''))
  // 계산 모드: normal = 평년만(종전), this_year = 심는 날~어제 실측 + 열흘 예보 + 평년(2026-10 2단계).
  // 기본은 올해 모드 — 지역을 고르지 않아도 전국 8지점 실측으로 계산한다. URL mode= 로 왕복.
  const [mode, setMode] = useState<CalendarMode>(() => (searchParams.get('mode') === 'normal' ? 'normal' : 'this_year'))
  // 벼 품종(v2 온도×일장 모형). 빈 값 = 생태형 평균. URL cultivar= 로 왕복.
  const [cultivar, setCultivar] = useState(() => searchParams.get('cultivar') ?? '')
  // 작물·심는 날이 이미 있으면(새로고침·저장값) '계산하는 중'으로 시작 — '작물과 심는 날을 고르세요' 안내가 한 번 번쩍이지 않게
  const [schedule, setSchedule] = useState<ScheduleState>(() => (cropKey && /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? { kind: 'loading' } : { kind: 'idle' }))
  useEffect(() => { writeCalendarLast(cropKey, startDate) }, [cropKey, startDate])
  // 결과를 유지한 채 다시 받는 중(stale-while-revalidate). 화면이 멎은 것처럼 보이지 않게 표시한다.
  const [refreshing, setRefreshing] = useState(false)
  // 서버가 예보를 뒤에서 받는 중(meta.this_year.forecast.pending)이면 잠시 뒤 같은 조건으로 다시 받는다.
  const pendingRetryRef = useRef(0)
  const requestRef = useRef(0)
  const dateInputRef = useRef<HTMLButtonElement | null>(null)
  const today = todayIso()
  // 모드 전환 안내(1회): 지역이 처음 반영된 순간에만 띄운다.
  // 지역 반영 안내는 이 화면에서 지역을 새로 고를 때만 — 주소·내 농장으로 지역이 이미 정해진 채 열면(새로고침 포함)
  // 결과가 온 뒤 안내 상자가 끼어들며 아래가 밀렸다(2026-11 새로고침 전수 조사)
  const modeNoticeSeen = useRef(Boolean(region?.code))
  const [showModeNotice, setShowModeNotice] = useState(false)
  // 간트와 표의 양방향 강조 상태는 여기(CalendarPage)가 소유한다.
  const [activeRowKey, setActiveRowKey] = useState<string | null>(null)
  // 심는 날 드래그(§F): 드래그 중에는 URL 갱신을 멈추고 조회를 빠르게 디바운스한다.
  const draggingRef = useRef(false)
  const firstFetchDoneRef = useRef(false)
  // 비교 지역 응답(간트 오버레이 §C-4) — 반증 패널이 올려준다.
  const [compareOverlay, setCompareOverlay] = useState<{ schedules: CalendarItem[]; label: string } | null>(null)

  useEffect(() => {
    let cancelled = false
    void fetchCalendarCropsCached().then((resp) => {
      if (!cancelled) setCropsResponse(resp)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const crops: CalendarCrop[] = useMemo(() => cropsResponse?.crops ?? [], [cropsResponse])
  const selectedCrop = crops.find((crop) => crop.key === cropKey) ?? null
  const regionEnabled = cropsResponse?.region?.enabled ?? false

  const urlParams = useCallback(
    (crop: string, start: string, regionCode?: string | null, nextMode: CalendarMode = mode) => {
      const sp: Record<string, string> = { crop, start }
      if (regionCode) sp.region = regionCode
      if (nextMode === 'normal') sp.mode = 'normal'
      if (cultivar) sp.cultivar = cultivar
      return sp
    },
    [mode, cultivar],
  )

  // react-router 는 URL 이 바뀔 때마다 setSearchParams 를 새로 만든다. 그걸 runFetch 의존성에 넣으면
  // '조회 → URL 갱신 → runFetch 재생성 → 조회 effect 재실행 → 같은 조회 한 번 더(+디바운스 300ms)'가
  // 돌아 입력마다 두 번 받고 1초 늦게 끝났다. ref 로 끊는다.
  const setSearchParamsRef = useRef(setSearchParams)
  useEffect(() => {
    setSearchParamsRef.current = setSearchParams
  }, [setSearchParams])
  const runFetchRef = useRef<((crop: string, start: string, regionCode?: string, opts?: { syncUrl?: boolean }) => void) | null>(null)
  const runFetch = useCallback(
    (crop: string, start: string, regionCode?: string, opts?: { syncUrl?: boolean }) => {
      const syncUrl = opts?.syncUrl ?? true
      const requestId = requestRef.current + 1
      requestRef.current = requestId
      // 이미 결과가 있으면 로딩으로 갈아엎지 않는다(stale-while-revalidate) — 드래그 중
      // 매 디바운스마다 간트가 사라지지 않게 하고, 작물·지역 전환 깜빡임도 없앤다.
      setSchedule((prev) => (prev.kind === 'ready' ? prev : { kind: 'loading' }))
      setRefreshing(true)
      void fetchCalendarSchedule(crop, start, regionCode, undefined, mode, cultivar || undefined).then((result) => {
        if (requestRef.current !== requestId) return
        setRefreshing(false)
        if (result.ok) {
          setSchedule({ kind: 'ready', data: result.data })
          const fc = result.data.meta.this_year?.forecast
          if (fc && !fc.available && fc.pending && pendingRetryRef.current < 4) {
            pendingRetryRef.current += 1
            window.setTimeout(() => {
              if (requestRef.current === requestId) runFetchRef.current?.(crop, start, regionCode, { syncUrl: false })
            }, 1500)
          } else {
            pendingRetryRef.current = 0
          }
          const applied = result.data.meta.region
          if (applied.applied && applied.code) writeLastValue(`calendar.regionMeta.${applied.code}`, { meta: { region: applied, weather: result.data.meta.weather } })
          if (applied.applied && applied.code) {
            // 딥링크(코드만)로 들어온 경우 시도/시군구 라벨을 응답 meta 로 채운다.
            setRegion({ code: applied.code, sido: applied.sido ?? '', sigungu: applied.sigungu ?? '' })
            setRegionSido(applied.sido ?? '')
            if (!modeNoticeSeen.current) {
              modeNoticeSeen.current = true
              setShowModeNotice(true)
            }
          }
          if (syncUrl) {
            setSearchParamsRef.current(urlParams(crop, start, applied.applied ? applied.code : null), { replace: true })
          }
        } else {
          setSchedule({ kind: 'error', message: result.message })
        }
      })
    },
    [mode, cultivar, urlParams],
  )
  useEffect(() => {
    runFetchRef.current = runFetch
  }, [runFetch])

  // 입력 확정 시 자동 조회 (§3-1 — [조회] 버튼을 두지 않는다). region·심는 날 변경도 재조회.
  // 드래그 중에는 startDate 가 '마우스가 멈췄을 때'만 바뀌므로 여기서는 움직임마다 조회하지 않는다.
  // 드래그로 들어온 변경은 URL 을 갱신하지 않는다(놓을 때 확정, §F-2).
  useEffect(() => {
    if (!cropKey || !/^\d{4}-\d{2}-\d{2}$/.test(startDate)) {
      setSchedule({ kind: 'idle' })
      setRefreshing(false)
      return
    }
    const fromDrag = draggingRef.current
    // 처음 열 때(새로고침)는 0.3초 모으지 않고 바로 받는다 — 입력을 바꿀 때만 모은다
    const firstRun = !firstFetchDoneRef.current
    firstFetchDoneRef.current = true
    const timer = window.setTimeout(
      () => runFetch(cropKey, startDate, region?.code, { syncUrl: !fromDrag }),
      fromDrag || firstRun ? 0 : 300,
    )
    return () => window.clearTimeout(timer)
  }, [cropKey, startDate, region?.code, mode, cultivar, runFetch])

  // 작물이 바뀌면 품종은 비운다(품종은 생태형에 묶여 있다)
  const prevCropRef = useRef(cropKey)
  useEffect(() => {
    if (prevCropRef.current !== cropKey) {
      prevCropRef.current = cropKey
      setCultivar('')
    }
  }, [cropKey])

  const onRegionSido = useCallback((name: string) => {
    // 시도 변경 = 재선택. 적용 지역을 비우고(전국으로 복귀) 시군구를 다시 고르게 한다.
    setRegionSido(name)
    setRegion(null)
  }, [])
  const onRegionPick = useCallback((pick: CalendarRegionPick) => {
    setRegion(pick)
    setRegionSido(pick.sido)
  }, [])
  const onRegionClear = useCallback(() => {
    setRegion(null)
    setRegionSido('')
  }, [])

  // 심는 날 드래그(§F). preview = 끄는 중(핀·입력 필드만 따라감), 마우스가 DRAG_SETTLE_MS 동안 멈추면
  // 그 날짜로 일정을 계산한다(움직이는 동안은 계산하지 않음 — 2026-10-05 형님 결정). commit = 놓을 때 확정.
  const onPlantingPreview = useCallback((nextIso: string) => {
    draggingRef.current = true
    setPreviewDate(nextIso)
    if (dragSettleRef.current) window.clearTimeout(dragSettleRef.current)
    dragSettleRef.current = window.setTimeout(() => {
      dragSettleRef.current = null
      setStartDate(nextIso) // 멈춘 자리에서만 계산
    }, DRAG_SETTLE_MS)
  }, [])
  const onPlantingCommit = useCallback(
    (nextIso: string) => {
      if (dragSettleRef.current) {
        window.clearTimeout(dragSettleRef.current)
        dragSettleRef.current = null
      }
      setPreviewDate(null)
      setStartDate(nextIso)
      if (cropKey) {
        // 드래그 중 미룬 URL 동기화를 여기서 확정한다(놓을 때만, 히스토리 오염 없음).
        setSearchParamsRef.current(urlParams(cropKey, nextIso, region?.code), { replace: true })
      }
      // 다음 렌더의 조회 effect 가 '드래그에서 온 변경'으로 보게 한 뒤 풀어 준다
      window.setTimeout(() => {
        draggingRef.current = false
      }, 0)
    },
    [cropKey, region?.code, urlParams],
  )
  useEffect(
    () => () => {
      if (dragSettleRef.current) window.clearTimeout(dragSettleRef.current)
    },
    [],
  )

  // 작물·심는 날이 바뀌면 간트 강조를 초기화(엉뚱한 행이 강조된 채 남지 않게).
  useEffect(() => {
    setActiveRowKey(null)
  }, [cropKey, startDate])

  const groupedCrops = useMemo(() => {
    const categories: { category: string; items: CalendarCrop[] }[] = []
    for (const crop of crops) {
      const bucket = categories.find((c) => c.category === crop.category)
      if (bucket) bucket.items.push(crop)
      else categories.push({ category: crop.category, items: [crop] })
    }
    return categories
  }, [crops])

  if (cropsResponse === undefined) {
    return (
      <div className="flex h-full items-center justify-center" role="status" aria-live="polite">
        <LoadingSpinner label="작기 캘린더를 불러오는 중" />
      </div>
    )
  }

  if (cropsResponse === null) {
    return (
      <div className="flex h-full items-center justify-center px-4">
        <p className="text-body text-subtle">
          작기 캘린더를 지금 사용할 수 없습니다. 잠시 후 다시 열어 주세요.
        </p>
      </div>
    )
  }

  const data = schedule.kind === 'ready' ? schedule.data : null
  // 배지·표는 실제 사용된 곡선 라벨을 쓴다(지역 적용 시 관측소 라벨 → 툴팁이 '전국 평균' 대신 관측소 문안).
  const weatherLabel = data?.meta.weather.label ?? cropsResponse.weather?.label ?? '전국 대표 평년 단일 곡선'
  const events = data ? growthEvents(data) : []
  const sparseNotice = data?.notices.find((n) => n.code === 'sparse_schedules') ?? null
  const occupancy = data ? buildFieldOccupancySentence(data) : null
  const regionApplied = data?.meta.region.applied ?? false
  const compareBaseLabel = regionApplied && region?.sigungu ? region.sigungu : '전국 평년'

  // 입력 카드 — PC는 작물·심는 날·시도·시군구를 한 줄, 좁은 화면은 두 칸·한 칸으로 쌓는다.
  // 고르는 칸 넷은 모두 같은 모양(44px·17px 글자·선 테두리) — 지역 고르기(RegionListbox)와 같게.
  const inputBar = (
    <section aria-label="작물과 심는 날 입력" className={INPUT_CARD_CLASS}>
      <div className={cn('grid grid-cols-2 gap-3', regionEnabled && 'lg:grid-cols-4')}>
        <div className="grid min-w-0 content-start">
          <label htmlFor="cal-crop" className="orfa-weather-label">작물</label>
          <select
            id="cal-crop"
            value={cropKey}
            onChange={(event) => {
              setCropKey(event.target.value)
              if (event.target.value) window.setTimeout(() => dateInputRef.current?.focus(), 0)
            }}
            className={cn('orfa-control orfa-weather-input mt-1.5 h-11 w-full min-w-0 cursor-pointer px-3', cropKey ? 'text-foreground' : 'text-muted-foreground')}
          >
            <option value="">작물을 고르세요</option>
            {groupedCrops.map((group) => (
              <optgroup key={group.category} label={group.category}>
                {group.items.map((crop) => (
                  <option key={crop.key} value={crop.key}>{crop.name}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>
        <div className="grid min-w-0 content-start">
          <label htmlFor="cal-start" className="orfa-weather-label">심는 날{selectedCrop ? `(${selectedCrop.start_label})` : ''}</label>
          <DatePicker
            ref={dateInputRef}
            id="cal-start"
            label={`심는 날${selectedCrop ? `(${selectedCrop.start_label})` : ''}`}
            value={previewDate ?? startDate}
            onChange={setStartDate}
            className="mt-1.5 w-full min-w-0"
          />
        </div>
        {regionEnabled ? (
          <CalendarRegionSelect className="contents" sido={regionSido} sigungu={region?.sigungu ?? ''} onSido={onRegionSido} onSigungu={onRegionPick} />
        ) : null}
      </div>
      {selectedCrop?.cultivars?.length ? (
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="grid min-w-0 content-start">
            <label htmlFor="cal-cultivar" className="orfa-weather-label">품종</label>
            <select
              id="cal-cultivar"
              value={cultivar}
              onChange={(event) => setCultivar(event.target.value)}
              className={cn('orfa-control orfa-weather-input mt-1.5 h-11 w-full min-w-0 cursor-pointer px-3', cultivar ? 'text-foreground' : 'text-muted-foreground')}
            >
              <option value="">{selectedCrop.name} 평균(품종 안 고름)</option>
              {selectedCrop.cultivars.map((cv) => (
                <option key={cv.name} value={cv.name}>
                  {cv.name}{cv.standard_heading ? ` · 해설서 출수 ${cv.standard_heading.replace('-', '/')}` : ''}
                </option>
              ))}
            </select>
          </div>
        </div>
      ) : null}
      {!regionEnabled || Boolean(region?.code) ? (
      <div className="mt-3 flex items-start gap-x-4 max-sm:flex-col-reverse max-sm:gap-y-1">
        {regionEnabled ? <RegionCaption data={data ?? cachedRegionMeta(region?.code)} pending={Boolean(region?.code) && !data} /> : <p className="text-label font-normal text-muted-foreground">{REGION_DISABLED_TEXT}</p>}
        {regionEnabled && (regionApplied || (Boolean(region?.code) && !data)) ? (
          <button type="button" onClick={onRegionClear} className="-my-2 inline-flex min-h-10 shrink-0 items-center whitespace-nowrap text-label text-foreground underline-offset-4 hover:underline max-sm:-mt-1 max-sm:self-end">
            지역 지우기(전국)
          </button>
        ) : null}
      </div>
      ) : null}
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border pt-3">
        <SegmentedControl<CalendarMode>
          label="기온 계산 방식"
          value={mode}
          onChange={setMode}
          options={[
            { value: 'this_year', label: '올해 기온(실측+예보+평년)' },
            { value: 'normal', label: '평년만' },
          ]}
        />
      </div>
    </section>
  )

  // 지역을 처음 고를 때 '관측소 평년으로 바뀜' 알림 — 눈에 보이는 띠는 2026-11 뺐고 화면낭독기에만 한 번 알린다
  const modeNotice = (
    <p role="status" className="sr-only">
      {showModeNotice ? '기온 자료가 관측소 평년으로 바뀌었습니다.' : ''}
    </p>
  )

  const comparePanel = data ? (
    <CalendarRegionCompare
      baseData={data}
      baseLabel={compareBaseLabel}
      crop={data.meta.crop_key}
      start={data.meta.start_date}
      weatherLabel={weatherLabel}
      onCompareChange={setCompareOverlay}
    />
  ) : null

  const scheduleBody =
    schedule.kind === 'error' ? (
      <ErrorState title="일정을 계산하지 못했습니다">{schedule.message}</ErrorState>
    ) : schedule.kind === 'loading' ? (
      <LoadingState label="일정을 계산하는 중" lines={4} />
    ) : schedule.kind === 'idle' ? (
      <EmptyState title="작물과 심는 날을 고르세요" />
    ) : null

  if (isMobile) {
    return (
      <MobileCalendarView
        inputBar={inputBar}
        modeNotice={modeNotice}
        comparePanel={regionEnabled ? comparePanel : null}
        scheduleBody={scheduleBody}
        data={data}
        events={events}
        weatherLabel={weatherLabel}
        today={today}
        sparseNotice={sparseNotice}
      />
    )
  }

  return (
    <PageFrame title="작기 캘린더">
      <div className="flex w-full flex-col gap-5">
        {inputBar}
        {modeNotice}
        {scheduleBody}

        {data ? (
          <div className="flex flex-col gap-5" aria-busy={refreshing || undefined} data-refreshing={refreshing ? 'true' : undefined}>
            {refreshing ? (
              <p role="status" className="-mb-3 px-1 text-label text-muted-foreground">
                새 조건으로 다시 계산하는 중… (예보를 처음 받는 지역은 몇 초 걸립니다)
              </p>
            ) : null}
            {/* 오늘 기준 — 가장 먼저 알고 싶은 것(휴대폰과 같은 순서) */}
            <CalendarTodayCard data={data} today={today} />
            {data.meta.this_year ? <CalendarThisYearCard meta={data.meta.this_year} /> : null}

            <section aria-labelledby="cal-schedule-title" className={CARD}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
                <h2 id="cal-schedule-title" className="text-heading text-foreground">작업 일정</h2>
                <Legend weatherLabel={weatherLabel} />
              </div>
              {sparseNotice ? <p className="mt-1 text-label font-normal leading-relaxed text-subtle">{sparseNotice.text}</p> : null}
              <div className="mt-4">
                <CalendarTimeline
                  data={data}
                  startDate={startDate}
                  today={today}
                  activeKey={activeRowKey}
                  onActiveKeyChange={setActiveRowKey}
                  plantingDate={previewDate ?? startDate}
                  draggable
                  onPlantingPreview={onPlantingPreview}
                  onPlantingCommit={onPlantingCommit}
                  compareSchedules={compareOverlay?.schedules ?? null}
                  compareLabel={compareOverlay?.label}
                  currentLabel={compareBaseLabel}
                />
              </div>
              {occupancy ? <p className="mt-1 text-body font-semibold text-foreground">{occupancy}</p> : null}
              <div className="mt-3">
                <CalendarScheduleTable
                  items={data.schedules}
                  weatherLabel={weatherLabel}
                  today={today}
                  activeKey={activeRowKey}
                  onActiveKeyChange={setActiveRowKey}
                />
              </div>
            </section>

            {regionEnabled ? comparePanel : null}

            {events.length ? (
              <section aria-labelledby="cal-growth-title" className={CARD}>
                <h2 id="cal-growth-title" className="text-heading text-foreground">생육단계</h2>
                <div className="mt-2">
                  <CalendarScheduleTable items={events} weatherLabel={weatherLabel} today={today} />
                </div>
              </section>
            ) : null}

            <CalendarWaterSection
              stages={data.water_level}
              weatherLabel={weatherLabel}
              today={today}
            />
          </div>
        ) : null}
      </div>
      <CalendarSource weatherLabel={weatherLabel} periodText={periodLabel(data)} withMethod={Boolean(data)} thisYear={Boolean(data?.meta.this_year)} />
    </PageFrame>
  )
}

type MobileTab = 'schedule' | 'growth' | 'water'

function MobileCalendarView({
  inputBar,
  modeNotice,
  comparePanel,
  scheduleBody,
  data,
  events,
  weatherLabel,
  today,
  sparseNotice,
}: {
  inputBar: React.ReactNode
  modeNotice: React.ReactNode
  comparePanel: React.ReactNode
  scheduleBody: React.ReactNode
  data: CalendarScheduleResponse | null
  events: CalendarItem[]
  weatherLabel: string
  today: string
  sparseNotice: { code: string; text: string } | null
}) {
  const [tab, setTab] = useState<MobileTab>('schedule')

  useEffect(() => {
    setTab('schedule')
  }, [data?.meta.crop_key, data?.meta.start_date])

  const tabs: { id: MobileTab; label: string; available: boolean }[] = [
    { id: 'schedule', label: '일정', available: true },
    { id: 'growth', label: '생육', available: events.length > 0 },
    { id: 'water', label: '논물', available: (data?.water_level.length ?? 0) > 0 },
  ]
  const visibleTabs = tabs.filter((t) => t.available)
  const activeTab = visibleTabs.some((t) => t.id === tab) ? tab : 'schedule'

  const scheduleRows = data
    ? [...data.schedules].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    : []
  const todayDividerIndex = scheduleRows.findIndex((item) => item.date > today)

  return (
    <PageFrame title="작기 캘린더">
      <div className="flex flex-col gap-4">
        {inputBar}
        {modeNotice}

        {data ? (
          <>
            <div className="sticky top-0 z-10 -mx-4 border-b border-border bg-background px-4 py-2">
              <p className="text-body font-semibold text-foreground">
                {data.meta.crop_name} · {data.meta.start_label} {formatCalendarDate(data.meta.start_date, 0)}
              </p>
            </div>

            <CalendarTodayCard data={data} today={today} compact />
            {data.meta.this_year ? <CalendarThisYearCard meta={data.meta.this_year} compact /> : null}

            {visibleTabs.length > 1 ? (
              // 보기 전환(DESIGN '보기 전환') — 탭 계약(화살표 키·tabpanel)이 아니라 SegmentedControl 과 같은 눌림 단추 묶음
              <div role="group" aria-label="캘린더 구획" className="grid grid-cols-[repeat(3,minmax(0,1fr))] gap-1 rounded-lg bg-muted p-1">
                {visibleTabs.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={activeTab === t.id}
                    onClick={() => setTab(t.id)}
                    className={`min-h-11 rounded-md px-2 text-body font-semibold transition-[background-color,color] ${
                      activeTab === t.id ? 'bg-card text-primary shadow-[inset_0_0_0_1.5px_var(--orfa-brand)]' : 'text-muted-foreground'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>
            ) : null}

            {activeTab === 'schedule' ? (
              <section aria-label="작업 일정" className="rounded-xl border border-border bg-card px-4 py-2">
                <p className="border-b border-border py-2 text-body font-semibold text-foreground">
                  {data.meta.counts.total}건 중 {data.meta.counts.gdd}건만 기온 반영
                </p>
                {sparseNotice ? (
                  <p className="border-b border-border py-2 text-label font-normal leading-relaxed text-subtle">{sparseNotice.text}</p>
                ) : null}
                <ul className="divide-y divide-border">
                  {scheduleRows.map((item, index) => (
                    <li key={`${item.type}-${item.name}-${index}`}>
                      {index === todayDividerIndex ? (
                        <p className="-mx-4 bg-muted px-4 py-1 text-label text-muted-foreground">
                          — 오늘 {formatCalendarDate(today, 0)} —
                        </p>
                      ) : null}
                      <div className="flex items-baseline gap-2 py-2.5">
                        <span className="orfa-numeric min-w-[84px] shrink-0 whitespace-nowrap text-body text-foreground">
                          {formatCalendarRange(item)}
                        </span>
                        <span className="min-w-[3em] flex-1 break-keep text-body font-semibold text-foreground">{item.name}</span>
                        <CalendarBadge basis={item.basis} weatherLabel={weatherLabel}>
                          <span className="ml-0.5 text-label font-normal text-muted-foreground">
                            {item.basis === 'gdd' ? '기온' : item.basis === 'input' ? '내가 정한 날' : item.basis_detail}
                          </span>
                        </CalendarBadge>
                      </div>
                    </li>
                  ))}
                  {todayDividerIndex === -1 ? (
                    <li>
                      <p className="-mx-4 bg-muted px-4 py-1 text-label text-muted-foreground">
                        — 오늘 {formatCalendarDate(today, 0)} (모든 작업일 이후) —
                      </p>
                    </li>
                  ) : null}
                </ul>
              </section>
            ) : null}

            {activeTab === 'growth' ? (
              <section aria-label="생육단계" className="rounded-xl border border-border bg-card px-4 py-2">
                <ul className="divide-y divide-border">
                  {events.map((item, index) => (
                    <li key={`${item.type}-${index}`} className="flex items-baseline gap-2 py-2.5">
                      <span className="orfa-numeric min-w-[84px] shrink-0 whitespace-nowrap text-body text-foreground">{formatCalendarRange(item)}</span>
                      <span className="min-w-[3em] flex-1 break-keep text-body font-semibold text-foreground">{item.name}</span>
                      <CalendarBadge basis={item.basis} weatherLabel={weatherLabel}>
                        <span className="ml-0.5 text-label font-normal text-muted-foreground">{item.basis === 'gdd' ? '기온' : ''}</span>
                      </CalendarBadge>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {activeTab === 'water' && data.water_level.length ? (
              <MobileWaterList data={data} weatherLabel={weatherLabel} today={today} />
            ) : null}

            {comparePanel}

            <p className="text-label font-normal leading-relaxed text-muted-foreground">
              심는 날은 내가 넣은 값입니다. 이 화면은 심는 날을 정해주지 않습니다.
            </p>
          </>
        ) : (
          scheduleBody
        )}
      </div>
      <CalendarSource weatherLabel={weatherLabel} periodText={periodLabel(data)} withMethod={Boolean(data)} thisYear={Boolean(data?.meta.this_year)} />
    </PageFrame>
  )
}

function MobileWaterList({
  data,
  weatherLabel,
  today,
}: {
  data: CalendarScheduleResponse
  weatherLabel: string
  today: string
}) {
  return (
    <section aria-label="논물 관리" className="rounded-xl border border-border bg-card px-4 py-2">
      <ul className="divide-y divide-border">
        {data.water_level.map((stage) => {
          const isNow = stage.date <= today && today <= stage.date_end
          return (
            <li key={stage.stage} className={`-mx-4 px-4 py-2.5 ${isNow ? 'bg-[var(--orfa-brand-softer)]' : ''}`}>
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-body font-semibold text-foreground">
                  {stage.name.replace('(유수형성기)', '')}
                  {isNow ? <span className="ml-1 text-label font-semibold text-[var(--orfa-brand)]">← 지금</span> : null}
                </span>
                <span className="orfa-numeric text-label font-normal text-foreground">
                  {formatCalendarDate(stage.date, stage.year_offset)}~{formatCalendarDate(stage.date_end, stage.year_offset)}
                </span>
                <CalendarBadge basis={stage.basis} weatherLabel={weatherLabel}>
                  <span className="ml-0.5 text-label font-normal text-muted-foreground">{stage.basis === 'gdd' ? '기온' : ''}</span>
                </CalendarBadge>
              </div>
              <div className="mt-1 flex items-center gap-2">
                <span className="orfa-numeric text-label font-normal text-foreground">{formatDepth(stage.depth_cm)}</span>
                <span
                  aria-hidden="true"
                  className="h-2.5 rounded-sm bg-[var(--orfa-brand)]"
                  style={{ width: `${Math.max(2, (stage.depth_cm / 8) * 64)}px`, opacity: stage.depth_cm === 0 ? 0.15 : 0.85 }}
                />
              </div>
            </li>
          )
        })}
      </ul>
      <div className="mt-2 space-y-2 pb-2 text-label font-normal leading-relaxed text-subtle">
        <div className="rounded-lg border border-caution-line bg-caution-soft px-3 py-2.5 text-caution">
          ※ 관행 재배 기준의 표준 물관리 값입니다. 우렁이농법은 이앙 직후 6~10cm 담수를 요구하고,
          중간물떼기(0cm)는 우렁이에 해가 됩니다. 쌀겨농법도 초기 담수 유지가 전제입니다. 유기농으로
          재배하신다면 이 표를 그대로 따르지 마십시오.
        </div>
      </div>
    </section>
  )
}
