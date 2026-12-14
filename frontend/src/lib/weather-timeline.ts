// 기상 시간표 — 기상 화면의 '앞으로 24시간'·날짜별 시간대 목록·방제 표시를 만드는 순수 계산.
// 새 기준값을 만들지 않는다: 방제 표시는 weather-advisory-rules의 '방제 적합도' 기준값을 시간 칸마다 그대로 적용한다.
// (24시간 '피하기' 카드의 이름만 시간표에 가능한 시간이 남았을 때 '가능 시간만'으로 맞춘다 — reconcileSprayCard)
import type { WeatherAll, WeatherDayItem, WeatherDaySlot } from '@/types/dashboard'
import {
  formatPrecipitation,
  makeFarmWorkCards,
  parseRainMeasurement,
  parseWeatherNumber,
  PREFERRED_SPRAY_WIND_MAX_MS,
  PREFERRED_SPRAY_WIND_MIN_MS,
  SPRAY_RAIN_RISK_MM,
  type ActiveWarningSummary,
  type AdvisoryCard,
  type WeatherAdvisorySummary,
} from './weather-advisory-rules'
import { skyName } from './weather-display'

export type SprayHour = 'ok' | 'check' | 'bad' | 'unknown'

export type HourSlot = {
  key: string
  date: string
  time: string
  hour: number
  at: number
  temp: number | null
  sky: string
  pop: number | null
  rainMm: number | null
  /** 0이면 '0', 범위·정성 값이면 그 글자 */
  rainLabel: string
  wind: number | null
  /** 숫자가 없으면(단기예보 연장일) '약한 바람' 같은 정도 */
  windText: string
  windDir: string
  windDeg: number | null
  humidity: number | null
  spray: SprayHour
  sprayReason: string
}

export const SPRAY_LABEL: Record<SprayHour, string> = {
  ok: '가능',
  check: '조건 확인',
  bad: '피하기',
  unknown: '자료 없음',
}

/** 뿌린 뒤 약제가 마르는 데 드는 시간 — 이 안에 비 칸이 있으면 '가능'도 '조건 확인'으로 둔다.
 *  근거: 대부분 살충제는 식물체에 자리잡기까지 2~6시간이 필요하다(MSU_RAINFAST) — 긴 쪽을 쓰고, 약제 라벨이 우선이다. */
export const SPRAY_RAIN_LOOKAHEAD_HOURS = 6

export const SPRAY_RULE_TEXT = `비 ${SPRAY_RAIN_RISK_MM}mm 초과·강수확률 60% 이상·풍속 ${PREFERRED_SPRAY_WIND_MAX_MS}m/s 넘으면 피하기, 풍속 ${PREFERRED_SPRAY_WIND_MIN_MS}m/s 미만·기온 30° 이상·습도 30% 이하·${SPRAY_RAIN_LOOKAHEAD_HOURS}시간 안에 비 예보면 조건 확인`

const isRainBad = (slot: HourSlot) => slot.spray === 'bad' && /^비 /.test(slot.sprayReason)

/** '가능' 칸 뒤 SPRAY_RAIN_LOOKAHEAD_HOURS 안에 비 칸이 있으면 '조건 확인'으로 — 뿌리자마자 비가 오는 시간을 '가능'으로 두지 않는다.
 *  source는 비 칸을 찾을 시간표(자정을 넘어 다음 날 칸까지 보려면 더 넓은 것을 넘긴다). */
export function markRainAhead(slots: HourSlot[], source: HourSlot[] = slots): HourSlot[] {
  const rainAt = source.filter(isRainBad).map((slot) => slot.at).sort((a, b) => a - b)
  if (!rainAt.length) return slots
  return slots.map((slot) => {
    if (slot.spray !== 'ok') return slot
    const next = rainAt.find((at) => at > slot.at && at <= slot.at + SPRAY_RAIN_LOOKAHEAD_HOURS * 3_600_000)
    if (next == null) return slot
    return { ...slot, spray: 'check' as const, sprayReason: `${Math.round((next - slot.at) / 3_600_000)}시간 뒤 비 예보` }
  })
}

const WIND_DIRS = ['북', '북북동', '북동', '동북동', '동', '동남동', '남동', '남남동', '남', '남남서', '남서', '서남서', '서', '서북서', '북서', '북북서']

function vecLabel(deg?: string | null) {
  const n = parseWeatherNumber(deg)
  return n == null ? '' : WIND_DIRS[Math.floor((n + 11.25) / 22.5) % 16] ?? ''
}

export function kmaTime(date: string, time: string) {
  return new Date(
    Number(date.slice(0, 4)), Number(date.slice(4, 6)) - 1, Number(date.slice(6, 8)),
    Number(time.slice(0, 2)), Number(time.slice(2, 4) || '0'),
  ).getTime()
}

/** '방제 적합도' 판정(makeFarmWorkCards)의 기준값을 한 시간 칸에 적용 */
export function sprayForHour(rainMm: number | null, pop: number | null, wind: number | null, temp: number | null, humidity: number | null): { state: SprayHour; reason: string } {
  if ((rainMm ?? 0) > SPRAY_RAIN_RISK_MM) return { state: 'bad', reason: `비 ${rainMm}mm` }
  if ((pop ?? 0) >= 60) return { state: 'bad', reason: `비 올 확률 ${pop}%` }
  if (wind == null) return { state: 'unknown', reason: '풍속 자료 없음' }
  if (wind > PREFERRED_SPRAY_WIND_MAX_MS) return { state: 'bad', reason: `바람 ${wind}m/s` }
  if (wind < PREFERRED_SPRAY_WIND_MIN_MS) return { state: 'check', reason: `약한 바람 ${wind}m/s` }
  if ((temp ?? 0) >= 30) return { state: 'check', reason: `기온 ${temp}°` }
  if ((humidity ?? 100) <= 30) return { state: 'check', reason: `습도 ${humidity}%` }
  return { state: 'ok', reason: `바람 ${wind}m/s` }
}

/** 단기예보 한 칸 → 시간 칸. 연장일은 강수량·풍속이 양이 아니라 정도로만 와서 숫자로 읽지 않는다. */
export function slotFromDay(day: WeatherDayItem, slot: WeatherDaySlot): HourSlot {
  const rain = parseRainMeasurement(slot.pcp_measurement ?? slot.pcp_label ?? slot.pcp)
  const extended = Boolean(day.extended)
  const wind = extended ? null : parseWeatherNumber(slot.wsd)
  const pop = parseWeatherNumber(slot.pop)
  const temp = parseWeatherNumber(slot.temp)
  const humidity = parseWeatherNumber(slot.reh)
  const rainMm = extended ? null : rain.valueMm
  const level = slot as WeatherDaySlot & { rain_level?: string | null; wind_level?: string | null }
  const spray = extended ? { state: 'unknown' as const, reason: '연장 예보 — 바람 세기만 나옴' } : sprayForHour(rainMm, pop, wind, temp, humidity)
  return {
    key: `${day.date}${slot.time}`,
    date: day.date,
    time: slot.time,
    hour: Number(slot.time.slice(0, 2)),
    at: kmaTime(day.date, slot.time),
    temp,
    sky: skyName(slot.sky, slot.pty),
    pop,
    rainMm,
    rainLabel: extended ? (level.rain_level ?? (rain.valueMm === 0 ? '0' : '')) : rain.valueMm === 0 ? '0' : formatPrecipitation(rain),
    wind,
    windText: wind != null ? `${wind}` : (level.wind_level ?? '–'),
    windDir: slot.vec_label ?? vecLabel(slot.vec),
    windDeg: parseWeatherNumber(slot.vec),
    humidity,
    spray: spray.state,
    sprayReason: spray.reason,
  }
}

/** 단기예보 칸에 초단기예보(앞 6시간)를 덮은 한 줄 시간표 — summarizeNext24Hours와 같은 우선순위 */
export function buildTimeline(data: WeatherAll): HourSlot[] {
  const map = new Map<string, HourSlot>()
  for (const day of data.daily?.days ?? []) {
    for (const slot of day.slots ?? []) {
      const h = slotFromDay(day, slot)
      map.set(h.key, h)
    }
  }
  for (const item of data.hourly?.items ?? []) {
    const key = `${item.date}${item.time}`
    const base = map.get(key)
    const rain = parseRainMeasurement(item.rain1h_measurement ?? item.rain1h)
    // 초단기 강수가 비어 있으면 단기예보 값을 그대로 둔다(summarizeNext24Hours와 같음)
    const rainMm = rain.isMissing && base ? base.rainMm : rain.valueMm
    const rainLabel = rain.isMissing && base ? base.rainLabel : rain.valueMm === 0 ? '0' : formatPrecipitation(rain)
    const wind = parseWeatherNumber(item.wind) ?? base?.wind ?? null
    const pop = parseWeatherNumber((item as { pop?: string }).pop) ?? base?.pop ?? null
    const temp = parseWeatherNumber(item.temp) ?? base?.temp ?? null
    const humidity = parseWeatherNumber(item.humidity) ?? base?.humidity ?? null
    const spray = sprayForHour(rainMm, pop, wind, temp, humidity)
    map.set(key, {
      key,
      date: item.date,
      time: item.time,
      hour: Number(item.time.slice(0, 2)),
      at: kmaTime(item.date, item.time),
      temp,
      sky: skyName(item.sky, item.pty) || base?.sky || '',
      pop,
      rainMm,
      rainLabel,
      wind,
      windText: wind != null ? `${wind}` : base?.windText ?? '–',
      windDir: (item.vec_label ?? vecLabel(item.vec)) || base?.windDir || '',
      windDeg: parseWeatherNumber(item.vec) ?? base?.windDeg ?? null,
      humidity,
      spray: spray.state,
      sprayReason: spray.reason,
    })
  }
  return markRainAhead([...map.values()].sort((a, b) => a.at - b.at))
}

/** 판단 기준 시각 — 실황 발표 시각(없으면 초단기·단기 발표 시각) */
export function referenceTime(data: WeatherAll) {
  for (const part of [data.now, data.hourly, data.daily]) {
    if (part?.base_date?.length === 8 && part.base_time) return kmaTime(part.base_date, part.base_time)
  }
  return Date.now()
}

/** 기준 시각부터 n시간 안의 칸 */
export function nextHours(timeline: HourSlot[], data: WeatherAll, hours = 24) {
  const ref = referenceTime(data)
  return timeline.filter((slot) => slot.at >= ref && slot.at < ref + hours * 3_600_000)
}

/** 날짜 하나의 시간대 — 단기예보 칸 그대로(초단기 덮어쓰기 없이, 그날 합계와 맞게). 오늘은 기준 시각 1시간 전부터.
 *  그래서 앞 6시간은 '앞으로 24시간'(초단기예보로 덮음)과 값이 다를 수 있다 — 두 예보 자료의 차이다. */
export function daySlots(data: WeatherAll, day: WeatherDayItem) {
  const ref = referenceTime(data)
  const today = day.date === dateKey(ref)
  const slots = (day.slots ?? []).map((slot) => slotFromDay(day, slot)).filter((slot) => !today || slot.at >= ref - 3_600_000)
  // 비 칸은 다음 날 단기예보 칸까지 본다(밤늦은 칸 뒤 새벽 비)
  const all = (data.daily?.days ?? []).flatMap((d) => (d.slots ?? []).map((slot) => slotFromDay(d, slot)))
  return markRainAhead(slots, all)
}

/** 날짜 칸에 쓰는 기온 범위. 오늘은 발표 시각이 지나면서 06시(일 최저)·15시(일 최고) 칸이 빠진다 — 빠진 쪽만
 *  지금 기온(실황)과 남은 단기예보 칸으로 다시 잡는다('지금 13°' 옆에 '오늘 9~9°'가 나오지 않게).
 *  15시 칸이 남아 있으면 공식 일 최고(TMX)를 그대로 쓴다(평년 비교 normalsVerdict와 같은 값). */
export function dayTempRange(data: WeatherAll, day: WeatherDayItem): { min: number | null; max: number | null; partial: boolean } {
  const whole = { min: parseWeatherNumber(day.tmn), max: parseWeatherNumber(day.tmx) }
  if (day.date !== dateKey(referenceTime(data))) return { ...whole, partial: false }
  const times = new Set((day.slots ?? []).map((slot) => slot.time))
  const keepMin = times.has('0600') && whole.min != null
  const keepMax = times.has('1500') && whole.max != null
  if (keepMin && keepMax) return { ...whole, partial: false }
  // 실황 결측값(-998.9 등)은 버린다
  const observed = parseWeatherNumber(data.now?.data?.T1H)
  const values = [...daySlots(data, day).map((slot) => slot.temp), observed != null && observed > -90 && observed < 60 ? observed : null]
    .filter((value): value is number => value != null)
  if (!values.length) return { ...whole, partial: true }
  // 예보 칸은 정수, 실황은 소수 첫째 자리라 정수로 맞춘다('11.6° / 9°'처럼 섞이지 않게)
  return {
    min: keepMin ? whole.min : Math.round(Math.min(...values)),
    max: Math.round(Math.max(...values, ...(keepMax ? [whole.max as number] : []))),
    partial: true,
  }
}

/** 지금 시각을 예보 칸 시각(kmaTime — 한국 시각을 기기 시간대 값으로 만든 것)과 견줄 수 있는 값으로 */
export function kstNowAsKmaTime(nowMs: number = Date.now()) {
  const kst = new Date(nowMs + 9 * 3_600_000)
  return new Date(kst.getUTCFullYear(), kst.getUTCMonth(), kst.getUTCDate(), kst.getUTCHours(), kst.getUTCMinutes()).getTime()
}

/** 24시간 안에 비·센 바람이 있지만 기준을 모두 맞는 시간이 남아 있을 때의 방제 판단 이름(경고색은 그대로) */
export const SPRAY_WINDOW_LABEL = '가능 시간만'

/** '피하기'의 원인(marker) → 시간표에서 그 원인을 보여 주는 칸의 이유 글, 바꿔 쓸 안내 */
const SPRAY_WINDOW_RULES: Record<string, { reason: RegExp; description: string }> = {
  강수: {
    reason: /^비 /,
    description: '비 예보가 있습니다. 비 오는 시간은 피하고 ‘방제 가능 시간’에만 하되, 뿌린 뒤 비가 오기까지 두어야 하는 시간은 약제 라벨의 강우 전후 제한을 먼저 확인하십시오.',
  },
  풍속: {
    reason: /^바람 /,
    description: `바람이 권장 상한(${PREFERRED_SPRAY_WIND_MAX_MS}m/s)을 넘는 시간이 있습니다. 그 시간은 피하고 ‘방제 가능 시간’에만 하되, 인접 포장·수계·민가 방향을 먼저 확인하십시오.`,
  },
}

/** 방제 카드의 말을 시간표와 맞춘다 — '피하기' 옆에 '방제 가능 시간'이 함께 나오던 것(2026-11 점검).
 *  아래 둘이 모두 맞을 때만 이름을 '가능 시간만'으로, 안내를 '그 시간에만'으로 바꾼다. 경고(tone risk·빨강)는 그대로 둔다.
 *   ① '피하기'의 원인이 시간표에 보인다(비·센 바람 칸이 있다). 실황 바람·오늘 최대값처럼 표에 없는 원인이면 그대로 '피하기'.
 *   ② 아직 끝나지 않은 '가능' 칸이 있다(이미 지난 칸만 남았으면 그대로 '피하기').
 *  특보로 바뀐 카드(○○주의보 발효)와 다른 판단은 건드리지 않는다. 비 오기 전 얼마나 띄울지는 판단하지 않는다(라벨 확인 안내). */
export function reconcileSprayCard(card: AdvisoryCard, next: HourSlot[], now: number = kstNowAsKmaTime()): AdvisoryCard {
  if (card.title !== '방제 적합도' || card.label !== '피하기') return card
  const rule = SPRAY_WINDOW_RULES[card.marker]
  if (!rule) return card
  if (!next.some((slot) => slot.spray === 'bad' && rule.reason.test(slot.sprayReason))) return card
  if (!next.some((slot) => slot.spray === 'ok' && slot.at + 3_600_000 > now)) return card
  return { ...card, label: SPRAY_WINDOW_LABEL, description: rule.description }
}

/** 작업 판단 카드(화면용) — makeFarmWorkCards 결과에서 방제 카드만 앞으로 24시간 시간표와 맞춘 것. 화면은 이것만 쓴다. */
export function makeWorkCards(
  data: WeatherAll,
  activeWarnings?: ActiveWarningSummary | null,
  next: HourSlot[] = nextHours(buildTimeline(data), data, 24),
  now: number = kstNowAsKmaTime(),
): AdvisoryCard[] {
  return makeFarmWorkCards(data, activeWarnings).map((card) => reconcileSprayCard(card, next, now))
}

/** 날짜 칸으로 보여 줄 단기예보 날 — 맨 끝 날이 00시 한 칸뿐인 경우(발표 시각에 따라 생김)는 빼고 중기예보로 넘긴다 */
export function shortDays(data: WeatherAll): WeatherDayItem[] {
  const days = data.daily?.days ?? []
  return days.filter((day, index) => index === 0 || index < days.length - 1 || (day.slots?.length ?? 0) >= 4)
}

export function dateKey(ms: number) {
  const d = new Date(ms)
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`
}

const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토']

export function dateLabel(yyyymmdd: string) {
  const d = new Date(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8)))
  return `${d.getMonth() + 1}/${d.getDate()}(${DAY_NAMES[d.getDay()]})`
}

/** 기준 날짜와 견준 이름 — 목록 순서가 아니라 날짜 차이로(늦은 밤 '오늘' 칸이 비어도 어긋나지 않게) */
export function relativeDayName(yyyymmdd: string, data: WeatherAll) {
  const ref = new Date(referenceTime(data))
  const base = new Date(ref.getFullYear(), ref.getMonth(), ref.getDate()).getTime()
  const target = new Date(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8))).getTime()
  const diff = Math.round((target - base) / 86_400_000)
  return diff === 0 ? '오늘' : diff === 1 ? '내일' : diff === 2 ? '모레' : dateLabel(yyyymmdd)
}

export function windPeak(slots: HourSlot[]) {
  return slots.reduce<HourSlot | null>((best, slot) => (slot.wind != null && (best?.wind == null || slot.wind > best.wind) ? slot : best), null)
}

/** '앞으로 24시간 비' 큰 글자 — 비가 없으면 '없음' */
export function rainHeadline(sum: WeatherAdvisorySummary) {
  const m = sum.rain24Measurement
  if (m.valueMm === 0 && sum.precipitationTypeSignalCount === 0) return '없음'
  return formatPrecipitation(m)
}

/** 같은 방제 상태가 이어지는 구간 → '14~17시, 10/4(일) 6~9시' */
export function sprayRunText(slots: HourSlot[], want: SprayHour, limit = 3) {
  const runs: { from: HourSlot; to: HourSlot }[] = []
  let open: { from: HourSlot; to: HourSlot } | null = null
  for (const slot of slots) {
    // 예보 칸이 3시간 넘게 비면(발표 사이 빈 구간) 이어진 시간으로 치지 않는다
    if (open && slot.at - open.to.at > 3 * 3_600_000) open = null
    if (slot.spray === want) {
      if (open) open.to = slot
      else { open = { from: slot, to: slot }; runs.push(open) }
    } else open = null
  }
  const first = slots[0]?.date
  const day = (slot: HourSlot) => (slot.date === first ? '' : `${dateLabel(slot.date)} `)
  return runs.slice(0, limit).map((run) => {
    if (run.from.key === run.to.key) return `${day(run.from)}${run.from.hour}시`
    if (run.from.date === run.to.date) return `${day(run.from)}${run.from.hour}~${run.to.hour}시`
    return `${day(run.from)}${run.from.hour}시~${dateLabel(run.to.date)} ${run.to.hour}시`
  }).join(', ')
}

/** '방제 적합도' → '방제' */
export function advisoryShortTitle(card: { title: string }) {
  return card.title.replace(/ (적합도|필요도|위험)$/, '')
}
