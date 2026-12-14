// 기상 조회 부품 — 앞으로 24시간 요약, 날짜 탭, 시간대별 비·바람, 작업 판단(이유·기준·근거), 10일 예보.
// 판정·강수 계산은 weather-advisory-rules 그대로, 시간 칸은 weather-timeline.
import { Fragment, useState } from 'react'
import { useHorizontalScrollEdges } from '@/lib/use-scroll-edges'
import { scrollFadeStyle } from '@/lib/scroll-fade'
import { ChevronDown } from 'lucide-react'
import type { WeatherAll, WeatherDayItem } from '@/types/dashboard'
import {
  formatNumber,
  formatPrecipitation,
  makeDailyGuidance,
  parseRainMeasurement,
  PREFERRED_SPRAY_WIND_MAX_MS,
  WEATHER_ADVISORY_RULE_NOTES,
  WEATHER_ADVISORY_SOURCES,
  splitAdvisorySources,
  type AdvisoryCard,
  type WeatherAdvisorySource,
} from '@/lib/weather-advisory-rules'
import { advisoryTone, daySky, fmtTemp, normalFor, normalsVerdict, outlookSky, snowText } from '@/lib/weather-display'
import {
  advisoryShortTitle as shortTitle,
  dateLabel,
  dayTempRange,
  rainHeadline,
  relativeDayName,
  shortDays,
  SPRAY_LABEL,
  SPRAY_RULE_TEXT,
  sprayRunText,
  windPeak,
  type HourSlot,
  type SprayHour,
} from '@/lib/weather-timeline'
import { StatusBadge } from '@/components/system'
import { SkyIcon, WindArrow } from '@/components/farm/FarmRail'
import { useElementWidth } from '@/components/farm/use-farms'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { cn } from '@/lib/utils'
import type { WeatherView } from './use-weather'

/** 휴대폰 시간표 맨 오른쪽 칸 — 색 띠와 함께 쓰는 짧은 글자 */
const SPRAY_SHORT: Record<SprayHour, string> = { ok: '가능', check: '확인', bad: '피하기', unknown: '–' }

const SPRAY_BG: Record<SprayHour, string> = {
  ok: 'bg-success',
  check: 'bg-muted-foreground/45',
  bad: 'bg-danger',
  unknown: 'bg-muted',
}

/** 앞으로 24시간 — 비 · 최대 바람 · 방제 가능 시간 */
export function Next24Summary({ view }: { view: WeatherView }) {
  const { next24, next } = view
  const peak = windPeak(next)
  const rainHour = next.find((slot) => (slot.rainMm ?? 0) > 0)
  const okText = sprayRunText(next, 'ok')
  const windy = (next24.windMax ?? 0) > PREFERRED_SPRAY_WIND_MAX_MS
  return (
    <section aria-label="앞으로 24시간" className="mt-4 grid grid-cols-3 gap-x-8 gap-y-3 border-y border-border py-4 max-sm:grid-cols-2 max-sm:gap-x-5">
      <div>
        <p className="text-label text-muted-foreground">앞으로 24시간 비</p>
        <p className="mt-0.5 text-title text-foreground tabular-nums">{rainHeadline(next24)}</p>
        <p className="text-label font-normal text-muted-foreground">{rainHour ? `${rainHour.hour}시부터 · ` : ''}확률 최대 {next24.popMax ?? '–'}%</p>
      </div>
      <div>
        <p className="text-label text-muted-foreground">최대 바람</p>
        <p className={cn('mt-0.5 text-title tabular-nums', windy ? 'text-danger' : 'text-foreground')}>
          {formatNumber(next24.windMax)}<span className="ml-1 text-subheading font-medium text-muted-foreground">m/s</span>
        </p>
        <p className="text-label font-normal text-muted-foreground">
          {peak ? <>{peak.date === next[0]?.date ? '' : '내일 '}{peak.hour}시 {peak.windDir} <WindArrow deg={peak.windDeg} className="inline size-3.5 align-[-2px]" /></> : null}
        </p>
      </div>
      <div className="max-sm:col-span-2">
        <p className="text-label text-muted-foreground">방제 가능 시간</p>
        <p className="mt-0.5 text-subheading text-foreground">{okText || '없음'}</p>
        <p className="text-label font-normal text-muted-foreground">기온 {fmtTemp(next24.minTemp)}~{fmtTemp(next24.maxTemp)}°</p>
      </div>
    </section>
  )
}

export type HourMode = 'next' | string

/** 앞으로 24시간 | 오늘 | 내일 | … */
/** 고른 칸 — DESIGN.md '보기 전환'(흰 칸 + 남색 테두리 1.5px·남색 글자). 날짜 탭과 작업 판단 칸이 같은 모양을 쓴다 */
const VIEW_ON = 'bg-card text-primary shadow-[inset_0_0_0_1.5px_var(--orfa-brand)]'

export function DayTabs({ data, value, onChange }: { data: WeatherAll; value: HourMode; onChange: (mode: HourMode) => void }) {
  const tabs = [
    { key: 'next', main: '앞으로 24시간', sub: '날짜 넘어 이어 보기' },
    ...shortDays(data).map((day) => ({ key: day.date, main: relativeDayName(day.date, data), sub: `${tempRangeText(data, day)} · 비 ${day.pop_max ?? 0}%` })),
  ]
  // 휴대폰에서 넘치면 더 밀 수 있는 쪽 끝을 흐리게(merged #77)
  const { ref: rowRef, canScrollLeft, canScrollRight } = useHorizontalScrollEdges<HTMLDivElement>()
  return (
    // 보기 전환(DESIGN '보기 전환') — 고른 날이 아래 여러 칸(시간대·판단)을 함께 바꾸므로 탭이 아니라 눌림 단추 묶음
    <div ref={rowRef} role="group" aria-label="시간대 범위" className="-mx-1 flex scroll-px-8 gap-1 overflow-x-auto pb-1" style={scrollFadeStyle(canScrollLeft, canScrollRight)}>
      {tabs.map((tab) => {
        const active = value === tab.key
        return (
          <button key={tab.key} type="button" aria-pressed={active} onClick={() => onChange(tab.key)}
            className={cn('flex min-h-12 shrink-0 flex-col items-start justify-center rounded-lg px-3 py-1.5 text-left', active ? VIEW_ON : 'hover:bg-muted')}>
            <span className="text-subheading">{tab.main}</span>
            <span className="text-label font-normal tabular-nums text-muted-foreground">{tab.sub}</span>
          </button>
        )
      })}
    </div>
  )
}

/** '9~13°' — 몇 시간만 남은 오늘은 지금 기온과 남은 시간 칸으로(dayTempRange) */
function tempRangeText(data: WeatherAll, day: WeatherDayItem) {
  const range = dayTempRange(data, day)
  return `${fmtTemp(range.min)}~${fmtTemp(range.max)}°`
}

/** 고른 날의 비·최대 바람·기온(평년 비교) */
export function DaySummary({ data, day, slots }: { data: WeatherAll; day: WeatherDayItem; slots: HourSlot[] }) {
  const rain = parseRainMeasurement(day.pcp_total_measurement ?? day.pcp_total_label ?? day.pcp_total)
  const rainText = day.extended ? (day.rain_level ?? '없음') : rain.valueMm === 0 ? '없음' : formatPrecipitation(rain)
  const peak = windPeak(slots)
  const verdict = normalsVerdict(day, normalFor(data.normals, day.date))
  const today = relativeDayName(day.date, data) === '오늘'
  const snow = snowText(day)
  const range = dayTempRange(data, day)
  return (
    <div className="grid grid-cols-3 gap-x-8 gap-y-4 max-sm:grid-cols-2 max-sm:gap-x-5">
      <div>
        <p className="text-label text-muted-foreground">비{today ? ' · 하루' : ''}</p>
        <p className="mt-0.5 text-title text-foreground tabular-nums">{rainText}</p>
        <p className="text-label font-normal text-muted-foreground">확률 최대 {day.pop_max ?? 0}%{snow ? <span className="font-semibold text-foreground"> · {snow}</span> : null}</p>
      </div>
      <div>
        <p className="text-label text-muted-foreground">최대 바람</p>
        <p className="mt-0.5 text-title text-foreground tabular-nums">
          {day.extended ? (day.wind_level ?? '–') : peak?.wind != null ? peak.wind : '–'}
          {!day.extended && peak?.wind != null ? <span className="ml-1 text-subheading font-medium text-muted-foreground">m/s</span> : null}
        </p>
        <p className="text-label font-normal text-muted-foreground">{day.extended ? '연장 예보 — 세기만 나옴' : peak ? `${peak.hour}시 ${peak.windDir}` : ''}</p>
      </div>
      <div className="max-sm:col-span-2">
        <p className="text-label text-muted-foreground">기온{range.partial ? ' · 지금부터' : ''}</p>
        <p className="mt-0.5 text-title text-foreground tabular-nums">{fmtTemp(range.min)}~{fmtTemp(range.max)}°</p>
        <p className="text-label font-normal text-muted-foreground" title={verdict?.detail}>{verdict ? `평년 ${verdict.range} · ${verdict.text}` : ''}</p>
      </div>
    </div>
  )
}

/** 시간대별 비·바람 — 넓으면 막대가 있는 표, 좁으면 숫자 목록 + 왼쪽 방제 색 띠 */
/** 처음에 보이는 시간 칸 수 — 나머지는 '더 보기'로(24줄 표가 작업 판단을 밀어내지 않게) */
const HOUR_PREVIEW = 12

export function HourList({ slots: allSlots }: { slots: HourSlot[] }) {
  const [ref, width] = useElementWidth<HTMLDivElement>()
  const [expanded, setExpanded] = useState(false)
  const hidden = expanded ? 0 : Math.max(0, allSlots.length - HOUR_PREVIEW)
  const slots = hidden ? allSlots.slice(0, HOUR_PREVIEW) : allSlots
  const narrow = width > 0 && width < 600
  const maxRain = Math.max(4, ...allSlots.map((s) => s.rainMm ?? 0))
  const maxWind = Math.max(PREFERRED_SPRAY_WIND_MAX_MS + 1, ...allSlots.map((s) => s.wind ?? 0))
  // 1mm 이상 비가 한 칸도 없으면(없음·'1mm 미만'뿐) 막대가 모두 비어 보이므로 그리지 않고 비 칸을 글자만 남겨 좁힌다
  const anyRain = allSlots.some((s) => (s.rainMm ?? 0) >= 1)
  if (!allSlots.length) return <p className="text-body text-muted-foreground">이 날은 남은 예보 시간이 없습니다.</p>
  return (
    <div ref={ref} data-testid="weather-hour-list">
      {narrow ? <p className="mb-2 text-label font-normal text-muted-foreground">맨 오른쪽 = 방제(<span className="text-success">가능</span> · 조건 확인 · <span className="text-danger">피하기</span>)</p> : null}
      {narrow ? (
        <ul className="tabular-nums" aria-label="시간대별 비·바람">
          <li className="grid grid-cols-[40px_60px_minmax(0,1fr)_minmax(0,1fr)_44px] gap-x-2 pb-1.5 pl-2.5 text-label text-muted-foreground"><span>시각</span><span>기온</span><span>비·확률</span><span className="text-right">바람</span><span className="text-right">방제</span></li>
          {slots.map((s, i) => {
            const strong = (s.wind ?? 0) > PREFERRED_SPRAY_WIND_MAX_MS
            const wet = (s.rainMm ?? 0) > 0 || (s.pop ?? 0) >= 60
            return (
              <Fragment key={s.key}>
                {i > 0 && s.date !== slots[i - 1].date ? <li className="border-t border-border pb-1 pt-3 text-label text-muted-foreground">{dateLabel(s.date)}</li> : null}
                <li className="relative grid min-h-11 grid-cols-[40px_60px_minmax(0,1fr)_minmax(0,1fr)_44px] items-center gap-x-2 border-t border-border/70 pl-2.5">
                  <span className={cn('absolute bottom-1.5 left-0 top-1.5 w-1 rounded-full', SPRAY_BG[s.spray])} aria-hidden="true" />
                  <span className="text-body font-medium text-foreground">{s.hour}시</span>
                  <span className="inline-flex items-center gap-1 text-body text-foreground"><SkyIcon sky={s.sky} className="size-[18px]" />{s.temp ?? '–'}°</span>
                  <span className={cn('text-body', wet ? 'font-semibold text-rain' : 'text-muted-foreground')}>
                    {(s.rainMm ?? 0) > 0 || (s.rainLabel && s.rainLabel !== '0') ? s.rainLabel : '–'}{s.pop != null ? <span className="text-label font-normal"> · {s.pop}%</span> : null}
                  </span>
                  <span className={cn('inline-flex items-center justify-end gap-1 text-body', strong ? 'font-semibold text-danger' : 'text-foreground')}>
                    <WindArrow deg={s.windDeg} className="size-3.5 text-muted-foreground" />{s.windText}
                  </span>
                  {/* 색 띠만으로 뜻을 전하지 않게 짧은 글자를 함께(휴대폰) */}
                  <span className={cn('text-right text-label', s.spray === 'bad' ? 'font-semibold text-danger' : s.spray === 'ok' ? 'text-success' : 'font-normal text-muted-foreground')}>
                    <span className="sr-only">{s.sky} · 방제 </span>{SPRAY_SHORT[s.spray]}
                  </span>
                </li>
              </Fragment>
            )
          })}
        </ul>
      ) : (
        <table className="w-full table-fixed tabular-nums">
          <caption className="sr-only">시간대별 하늘·기온·비·바람·방제</caption>
          <colgroup><col className="w-[56px]" /><col className="w-[80px]" /><col className={anyRain ? undefined : 'w-[150px]'} /><col /><col className="w-[96px]" /></colgroup>
          <thead>
            <tr className="text-left text-label text-muted-foreground">
              <th scope="col" className="pb-2 font-medium">시각</th>
              <th scope="col" className="pb-2 font-medium">기온</th>
              <th scope="col" className="pb-2 font-medium">비 <span className="font-normal">mm · 확률</span></th>
              <th scope="col" className="pb-2 font-medium">바람 <span className="font-normal">m/s</span></th>
              <th scope="col" className="pb-2 font-medium">방제</th>
            </tr>
          </thead>
          <tbody>
            {slots.map((s, i) => {
              const strong = (s.wind ?? 0) > PREFERRED_SPRAY_WIND_MAX_MS
              const wet = (s.rainMm ?? 0) > 0 || (s.pop ?? 0) >= 60
              return (
                <Fragment key={s.key}>
                  {i > 0 && s.date !== slots[i - 1].date ? (
                    <tr className="border-t border-border"><th scope="rowgroup" colSpan={5} className="pb-1 pt-3 text-left text-label font-medium text-muted-foreground">{dateLabel(s.date)}</th></tr>
                  ) : null}
                  <tr className="border-t border-border/70">
                    <th scope="row" className="py-2 pr-2 text-left text-body font-medium text-foreground">{s.hour}시</th>
                    <td className="py-2"><span className="inline-flex items-center gap-1.5 text-body text-foreground"><SkyIcon sky={s.sky} className="size-5" />{s.temp ?? '–'}°<span className="sr-only"> {s.sky}</span></span></td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        {anyRain ? <div className="h-2 flex-1 rounded-full bg-muted"><div className="h-2 rounded-full bg-rain-soft" style={{ width: `${((s.rainMm ?? 0) / maxRain) * 100}%` }} /></div> : null}
                        <span className={cn('shrink-0 whitespace-nowrap text-label', anyRain ? 'w-[112px] text-right' : 'text-left', wet ? 'font-semibold text-rain' : 'font-normal text-muted-foreground')}>
                          {(s.rainMm ?? 0) > 0 || (s.rainLabel && s.rainLabel !== '0') ? s.rainLabel : '–'}{s.pop != null ? ` · ${s.pop}%` : ''}
                        </span>
                      </div>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="flex items-center gap-2">
                        <div className="relative h-2 flex-1 rounded-full bg-muted">
                          <div className={cn('h-2 rounded-full', strong ? 'bg-danger' : 'bg-foreground/35')} style={{ width: `${((s.wind ?? 0) / maxWind) * 100}%` }} />
                          <div aria-hidden="true" className="absolute -top-1 h-4 border-l border-dashed border-danger/70" style={{ left: `${(PREFERRED_SPRAY_WIND_MAX_MS / maxWind) * 100}%` }} />
                        </div>
                        <span className={cn('inline-flex w-[64px] shrink-0 items-center justify-end gap-1 text-label', strong ? 'font-semibold text-danger' : 'font-normal text-foreground')}>
                          <WindArrow deg={s.windDeg} className="size-3.5 text-muted-foreground" />{s.windText}
                        </span>
                      </div>
                    </td>
                    <td className="py-2">
                      <span className="inline-flex items-center gap-1.5 text-label font-normal text-foreground" title={s.sprayReason}><span className={cn('size-2.5 rounded-full', SPRAY_BG[s.spray])} />{SPRAY_LABEL[s.spray]}</span>
                    </td>
                  </tr>
                </Fragment>
              )
            })}
          </tbody>
        </table>
      )}
      {hidden ? (
        <button type="button" onClick={() => setExpanded(true)} aria-expanded={false}
          className="mt-1 inline-flex min-h-11 w-full items-center justify-center gap-1 rounded-lg border border-border text-label text-foreground hover:bg-muted">
          나머지 {hidden}시간 더 보기<ChevronDown className="size-4" aria-hidden="true" />
        </button>
      ) : null}
      <p className="mt-2 text-label font-normal text-muted-foreground">
        {narrow ? '' : `점선 = 방제 바람 상한 ${PREFERRED_SPRAY_WIND_MAX_MS}m/s · `}{SPRAY_RULE_TEXT}. 약제 라벨 지시가 먼저입니다.
      </p>
    </div>
  )
}

/** 근거 링크 줄 — 국내 자료는 문서 이름, 해외 참고는 기관 이름으로 짧게 */
function SourceLinks({ sources, labelKey }: { sources: WeatherAdvisorySource[]; labelKey: 'label' | 'organization' }) {
  return (
    <>
      {sources.map((source, index) => (
        <span key={source.id}>{index ? ' · ' : ''}<a href={source.url} target="_blank" rel="noreferrer" className="underline underline-offset-2 hover:text-foreground">{source[labelKey]}</a></span>
      ))}
    </>
  )
}

/** 판단 하나의 이유(실제 값)·할 일·기준·근거 */
function JudgementDetail({ card, slots }: { card: AdvisoryCard; slots: HourSlot[] }) {
  const note = WEATHER_ADVISORY_RULE_NOTES.find((n) => n.title === card.title)
  const sources = card.sourceIds.map((id) => WEATHER_ADVISORY_SOURCES.find((s) => s.id === id)).filter((s): s is NonNullable<typeof s> => Boolean(s))
  const split = splitAdvisorySources(sources)
  const isSpray = card.title.startsWith('방제')
  return (
    <dl className="grid gap-y-1 text-body [&>dd]:mb-3">
      <dt className="text-label text-muted-foreground">판단 이유</dt>
      <dd className="text-foreground tabular-nums">{card.detail}</dd>
      <dt className="text-label text-muted-foreground">할 일</dt>
      <dd className="text-subtle">{card.description}</dd>
      {isSpray ? (
        <>
          <dt className="text-label text-muted-foreground">방제 가능 시간</dt>
          <dd className="text-foreground">{sprayRunText(slots, 'ok') || '앞으로 24시간 안에는 기준을 모두 맞는 시간이 없습니다'}</dd>
        </>
      ) : null}
      {note ? (
        <>
          <dt className="text-label text-muted-foreground">기준</dt>
          <dd className="text-subtle">{note.summary}</dd>
        </>
      ) : null}
      {sources.length ? (
        <>
          <dt className="text-label text-muted-foreground">근거</dt>
          <dd className="text-label font-normal text-muted-foreground">
            <SourceLinks sources={split.domestic} labelKey="label" />
            {split.foreign.length ? (
              <span className="mt-1 block">해외 참고 <SourceLinks sources={split.foreign} labelKey="organization" /></span>
            ) : null}
          </dd>
        </>
      ) : null}
    </dl>
  )
}

/** 작업 판단 — 오늘(앞으로 24시간)은 네 가지 판단 중 하나를 골라 이유·기준을, 다른 날은 그날 판단 */
export function JudgementPanel({ view, day }: { view: WeatherView; day: WeatherDayItem | null }) {
  const [pick, setPick] = useState(() => view.cards.find((c) => c.tone === 'risk')?.title ?? view.cards[0]?.title ?? '')
  const card = view.cards.find((c) => c.title === pick) ?? view.cards[0]
  if (day) {
    const guide = makeDailyGuidance(day)
    const slots = view.timeline.filter((s) => s.date === day.date)
    return (
      <section id="weather-judgement" aria-labelledby="weather-judgement-title" className="space-y-3">
        <h2 id="weather-judgement-title" className="text-subheading text-foreground">{relativeDayName(day.date, view.data)} 작업 판단</h2>
        <StatusBadge tone={advisoryTone(guide.tone)}>{guide.title}</StatusBadge>
        <ul className="space-y-1.5 text-body text-subtle">{guide.detail.split(' · ').map((line) => <li key={line}>· {line}</li>)}</ul>
        <dl className="space-y-1 border-t border-border pt-3 text-body">
          <dt className="text-label text-muted-foreground">방제 가능 시간</dt>
          <dd className="text-foreground">{sprayRunText(slots, 'ok') || '기준을 모두 맞는 시간이 없습니다'}</dd>
        </dl>
        <p className="text-label font-normal text-muted-foreground">날짜별 판단은 그날 최고·최저·강수량·최대 풍속으로 냅니다. 네 가지 작업 판단은 ‘앞으로 24시간’에서 봅니다.</p>
      </section>
    )
  }
  return (
    <section id="weather-judgement" aria-labelledby="weather-judgement-title">
      <h2 id="weather-judgement-title" className="text-subheading text-foreground">작업 판단 <span className="font-normal text-muted-foreground">· 앞으로 24시간</span></h2>
      {/* 보기 전환 — 네 판단 중 하나를 골라 아래에 이유·기준을 본다(DESIGN '보기 전환', 기상 날짜 단추와 같은 방식) */}
      <div role="group" aria-label="작업 고르기" className="mt-3 grid grid-cols-2 gap-1">
        {view.cards.map((c) => (
          <button key={c.title} type="button" aria-pressed={c.title === card?.title} aria-controls="weather-judgement-detail" onClick={() => setPick(c.title)}
            className={cn('flex min-h-14 flex-col items-start justify-center rounded-lg px-3 py-1.5 text-left', c.title === card?.title ? VIEW_ON : 'hover:bg-muted')}>
            <span className="text-label text-muted-foreground">{shortTitle(c)}</span>
            <span className={cn('text-subheading', c.tone === 'risk' ? 'text-danger' : 'text-foreground')}>{c.label}</span>
          </button>
        ))}
      </div>
      {card ? <div className="mt-4" id="weather-judgement-detail"><JudgementDetail card={card} slots={view.next} /></div> : null}
    </section>
  )
}

export function OutlookList({ data }: { data: WeatherAll }) {
  const days = shortDays(data)
  const last = days.at(-1)?.date ?? ''
  const mid = (data.outlook?.days ?? []).filter((day) => day.date > last)
  const rows = [
    ...days.map((day) => {
      const rain = parseRainMeasurement(day.pcp_total_measurement ?? day.pcp_total_label ?? day.pcp_total)
      const verdict = normalsVerdict(day, normalFor(data.normals, day.date))
      const name = relativeDayName(day.date, data)
      const range = dayTempRange(data, day)
      const rainText = day.extended ? (day.rain_level ?? '') : rain.valueMm && rain.valueMm > 0 ? formatPrecipitation(rain) : ''
      return { key: day.date, name, sub: name.includes('/') ? '' : dateLabel(day.date), sky: daySky(day, data.hourly?.items), tmin: fmtTemp(range.min), tmax: fmtTemp(range.max), pop: day.pop_max ?? 0, rain: [rainText, snowText(day)].filter(Boolean).join(' · '), note: verdict && verdict.text !== '평년 수준' ? verdict.text : '', mid: false }
    }),
    ...mid.map((day) => {
      const verdict = normalsVerdict({ date: day.date, tmx: day.tmax?.toString() ?? null, tmn: day.tmin?.toString() ?? null, pop_max: null, sky_noon: null, pty_noon: null, slots: [{ time: '0600' }, { time: '1500' }] }, normalFor(data.normals, day.date))
      return { key: day.date, name: relativeDayName(day.date, data), sub: '', sky: outlookSky(day).split(' → ').at(-1) ?? '', tmin: fmtTemp(day.tmin), tmax: fmtTemp(day.tmax), pop: day.pop_max ?? 0, rain: '', note: verdict && verdict.text !== '평년 수준' ? verdict.text : '', mid: true }
    }),
  ]
  const firstMid = rows.findIndex((row) => row.mid)
  return (
    <div>
      <ul className="divide-y divide-border/70" aria-label="앞으로 10일 예보">
        {rows.map((row, index) => (
          <li key={row.key} className={cn('grid grid-cols-[minmax(0,1fr)_28px_88px_72px] items-center gap-x-3 py-2.5', index === firstMid && 'border-t-2 border-border')}>
            <span className="min-w-0">
              <span className="text-subheading text-foreground">{row.name}</span>
              {row.sub ? <span className="ml-1.5 text-label font-normal text-muted-foreground">{row.sub}</span> : null}
              {row.note ? <span className="block truncate text-label font-normal text-muted-foreground">평년보다 {row.note}</span> : null}
            </span>
            <SkyIcon sky={row.sky} className="size-5" />
            <span className="text-right tabular-nums"><span className="text-muted-foreground">{row.tmin}°</span> <span className="text-subheading text-foreground">{row.tmax}°</span></span>
            <span className={cn('text-right text-body tabular-nums', row.pop >= 60 ? 'font-semibold text-rain' : 'text-muted-foreground')}>
              {row.pop}%{row.rain ? <span className="block text-label font-normal">{row.rain}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-label font-normal text-muted-foreground">
        {days.length}일까지 동네 단기예보{mid.length ? ` · 굵은 선 아래는 ${data.outlook?.region ?? ''} 중기예보(오전·오후 중 높은 확률)` : ''} · 오른쪽 숫자는 비 올 확률
        {days.some((day) => day.extended) ? ' · 마지막 단기예보 날은 비·바람 양 대신 정도만 나옵니다' : ''}
      </p>
    </div>
  )
}
