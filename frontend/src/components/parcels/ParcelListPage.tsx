import { useMemo } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { ChevronRight, CloudSun, MapPinPlus, NotebookPen, Sprout } from 'lucide-react'
import { Action, EmptyState, PageFrame, SourceNote, StatusBadge } from '../system'
import { useFarms } from '../farm/use-farms'
import { readDiaryRecords } from '@/lib/diary-records'
import { kstMonthIso } from '@/lib/kst-date'
import { degree, diaryForParcel, listParcels, parcelHref, shortDate, type ParcelRef } from '@/lib/parcel-dashboard'
import { makeWorkCards } from '@/lib/weather-timeline'
import { advisoryTone, skyName } from '@/lib/weather-display'
import { makeSoilFieldCoreMetrics } from '@/lib/soil-field-display'
import { KpiTile } from './parts'
import { soilValueText } from '@/lib/soil-parcels'
import { soilParcelFor, useFarmWarnings, useFarmWeather, useParcelCrops, useRegionSoil } from './use-parcel-data'

/**
 * 내 필지(2026-11 형님 지시) — 판매자 관리 화면의 '상품 목록'처럼 등록한 필지를 한 표에 펴고, 줄을 누르면 그 필지 대시보드.
 * 필지 = 내 농장에 담은 지번(토양 검정에서 담는다).
 */
export default function ParcelListPage() {
  const farms = useFarms()
  const parcels = useMemo(() => listParcels(farms.farms), [farms.farms])
  const { crops } = useParcelCrops()
  const records = useMemo(() => readDiaryRecords(), [])
  // 이번 달은 한국 날짜로(일지 날짜가 한국 날짜) — UTC로 세면 매달 1일 0~9시에 지난달을 셌다
  const month = kstMonthIso()
  const monthCount = records.filter((r) => r.workDate.startsWith(month)).length
  const withCrop = parcels.filter((p) => crops[p.key]).length
  const navigate = useNavigate()
  const register = () => navigate('/soil', { state: { addParcel: true } })

  return (
    <PageFrame
      title="내 필지"
      width="wide"
      description={parcels.length ? `등록한 필지 ${parcels.length}곳` : undefined}
      actions={parcels.length ? <Action variant="primary" onClick={register}><MapPinPlus aria-hidden="true" />필지 등록</Action> : undefined}
    >
      {parcels.length ? (
        <>
          <div className="mb-4 grid grid-cols-3 gap-3 max-md:gap-2">
            <KpiTile icon={<MapPinPlus />} label="등록 필지" value={parcels.length} unit="곳" sub={`농장 ${farms.farms.filter((f) => f.lots.length).length}곳`} />
            <KpiTile icon={<Sprout />} label="작물 등록" value={`${withCrop}/${parcels.length}`} sub={withCrop < parcels.length ? `작물 없는 필지 ${parcels.length - withCrop}곳` : '모든 필지에 작물 있음'} subTone={withCrop < parcels.length ? 'caution' : undefined} />
            <KpiTile icon={<NotebookPen />} label="이번 달 일지" value={monthCount} unit="건" sub={records[0] ? `마지막 기록 ${shortDate(records[0].workDate)}` : '아직 기록 없음'} />
          </div>
          <section aria-label="필지 목록" className="overflow-hidden rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div aria-hidden="true" className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_2rem] gap-3 border-b border-border bg-muted px-4 py-2.5 text-label text-muted-foreground max-lg:hidden">
              <span>필지</span>
              <span>작물</span>
              <span>토양</span>
              <span>오늘 날씨</span>
              <span>최근 일지</span>
              <span aria-hidden="true" />
            </div>
            <ul className="divide-y divide-border">
              {parcels.map((parcel) => (
                <ParcelRow key={parcel.key} parcel={parcel} cropName={crops[parcel.key]?.name ?? null} lastDiary={diaryForParcel(records, parcel.label)[0]?.workDate ?? null} />
              ))}
            </ul>
          </section>
        </>
      ) : (
        <EmptyState
          title="아직 등록한 필지가 없습니다"
          action={<Action variant="primary" size="lg" onClick={register}><MapPinPlus aria-hidden="true" />필지 등록</Action>}
        >
          토양 검정에서 리를 찾아 내 필지(지번)를 담으면 여기에 모이고, 필지마다 기상·토양·비료·일지·시세를 한 화면에서 봅니다.
        </EmptyState>
      )}
      <SourceNote className="mt-6">기상 기상청 단기예보 · 토양 농촌진흥청 흙토람 토양검정 · 시세 KAMIS</SourceNote>
    </PageFrame>
  )
}

function ParcelRow({ parcel, cropName, lastDiary }: { parcel: ParcelRef; cropName: string | null; lastDiary: string | null }) {
  const weather = useFarmWeather(parcel.farm.weather)
  const soil = useRegionSoil(parcel.farm.soil)
  const soilItem = soil.status === 'ok' ? soilParcelFor(soil.data, parcel.lot) : null
  const ph = soilItem ? makeSoilFieldCoreMetrics(soilItem).find((m) => m.key === 'acid') : null
  const now = weather.status === 'ok' ? weather.data.hourly.items?.[0] : null
  // 기상 화면과 같은 방제 판단(특보 포함, 시간표와 맞춘 말) — 줄마다 다시 계산하지 않게 묶어 둔다
  const warnings = useFarmWarnings(parcel.farm.weather)
  const activeWarnings = warnings.status === 'ok' ? warnings.data.active : null
  const spray = useMemo(
    () => (weather.status === 'ok' ? makeWorkCards(weather.data, activeWarnings).find((c) => c.title === '방제 적합도') ?? null : null),
    [weather, activeWarnings],
  )
  return (
    <li>
      <Link
        to={parcelHref(parcel.farm.id, parcel.lot)}
        className="grid min-h-16 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.2fr)_minmax(0,1fr)_2rem] items-center gap-3 px-4 py-3 text-body hover:bg-muted max-lg:grid-cols-2 max-lg:gap-y-1.5"
      >
        <span className="min-w-0 max-lg:col-span-2">
          <span className="block truncate font-semibold text-foreground">{parcel.label}</span>
          <span className="block truncate text-label text-muted-foreground">{parcel.farm.label}</span>
        </span>
        <span className="min-w-0 truncate">
          <span className="sr-only">작물 </span>
          {cropName ? <span className="text-foreground">{cropName}</span> : <span className="text-muted-foreground">작물 미등록</span>}
        </span>
        <span className="min-w-0 truncate">
          <span className="sr-only">토양 </span>
          {soil.status === 'loading' ? <span className="text-muted-foreground">…</span>
            : ph && ph.value !== '-' ? <span className="text-foreground">pH {soilValueText(soilItem?.acid)} <span className="text-label text-muted-foreground">{ph.statusLabel}</span></span>
            : <span className="text-muted-foreground">검정 자료 없음</span>}
        </span>
        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="sr-only">오늘 날씨 </span>
          {weather.status === 'loading' ? <span className="text-muted-foreground">…</span>
            : now ? (
              <>
                <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground">
                  <CloudSun aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  {skyName(now.sky, now.pty)} {degree(now.temp)}
                </span>
                {spray ? <StatusBadge tone={advisoryTone(spray.tone)}>방제 {spray.label}</StatusBadge> : null}
              </>
            ) : <span className="text-muted-foreground">날씨 없음</span>}
        </span>
        <span className="min-w-0 truncate text-label text-muted-foreground">
          <span className="sr-only">최근 일지 </span>
          {lastDiary ? shortDate(lastDiary) : '기록 없음'}
        </span>
        <ChevronRight aria-hidden="true" className="size-4 justify-self-end text-muted-foreground max-lg:hidden" />
      </Link>
    </li>
  )
}
