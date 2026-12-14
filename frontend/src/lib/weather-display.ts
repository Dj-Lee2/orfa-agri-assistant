import type { AgriWeatherRecent, WeatherAll, WeatherDayItem, WeatherNormalDay, WeatherNormals, WeatherOutlookDay } from '@/types/dashboard'
import type { AdvisoryTone } from './weather-advisory-rules'
import type { Tone } from '@/components/system/tone'

// 기상 조회 화면에 쓰는 표시용 계산 — 화면 컴포넌트와 분리해 테스트한다.

/** 하늘 이름. 값이 없으면 빈 문자열(뜻 없는 '기상'을 쓰지 않는다). */
export function skyName(sky?: string | null, pty?: string | null): string {
  if (pty && pty !== '없음') {
    if (pty.includes('눈')) return '눈'
    if (pty.includes('소나기')) return '소나기'
    return '비'
  }
  if (sky === '맑음') return '맑음'
  if (sky === '구름많음') return '구름 많음'
  if (sky === '흐림') return '흐림'
  return ''
}

/** 날짜의 대표 하늘 — 정오 값, 없으면(오늘 오후 등) 남은 시각 중 정오에 가장 가까운 칸, 그래도 없으면 시간대 예보 첫 칸. */
export function daySky(day: WeatherDayItem, hourly?: WeatherAll['hourly']['items']): string {
  const noon = skyName(day.sky_noon, day.pty_noon)
  if (noon) return noon
  const slots = [...(day.slots ?? [])]
    .filter((slot) => skyName(slot.sky, slot.pty))
    .sort((a, b) => Math.abs(Number(a.time) - 1200) - Math.abs(Number(b.time) - 1200))
  if (slots[0]) return skyName(slots[0].sky, slots[0].pty)
  const hour = hourly?.find((item) => item.date === day.date && skyName(item.sky, item.pty))
  return hour ? skyName(hour.sky, hour.pty) : ''
}

/** 기온은 정수로(19, 25.0 → 25). 값이 없으면 '–'. */
export function fmtTemp(value?: string | number | null): string {
  if (value === null || value === undefined || value === '') return '–'
  const n = typeof value === 'number' ? value : Number.parseFloat(value)
  return Number.isFinite(n) ? `${Math.round(n)}` : '–'
}

function num(value?: string | null): number | null {
  if (value === null || value === undefined || value === '') return null
  const n = Number.parseFloat(value)
  return Number.isFinite(n) ? n : null
}

export type NormalsVerdict = {
  /** 표에 쓰는 짧은 말 */
  text: string
  /** 화면 읽기·툴팁용 긴 말 */
  detail: string
  /** 평년 범위 '최저~최고' */
  range: string
}

/** 예보 최고·최저를 그 날 평년 최고·최저와 각각 견준다(평균끼리 비교하면 25°인 날도 '낮음'이 될 수 있어서).
 *  2도 이상 차이 나는 쪽만 말하고, 둘 다 범위 안이면 '평년 수준'.
 *  기상청 일 최저는 06시, 최고는 15시 예보에 붙는다 — 그 시각이 이미 지나 남은 몇 시간으로 채운 값(늦은 시각의 '오늘')은
 *  하루 전체 평년과 견주면 틀린 결론이 나와 비교하지 않는다. */
export function normalsVerdict(day: WeatherDayItem, normal: WeatherNormalDay | null | undefined): NormalsVerdict | null {
  if (!normal) return null
  const times = new Set((day.slots ?? []).map((slot) => slot.time))
  const tmax = times.has('1500') ? num(day.tmx) : null
  const tmin = times.has('0600') ? num(day.tmn) : null
  if (tmax === null && tmin === null) return null
  const range = `${Math.round(normal.tmin)}~${Math.round(normal.tmax)}°`
  const parts: string[] = []
  const details: string[] = []
  const THRESHOLD = 2
  if (tmax !== null) {
    const d = tmax - normal.tmax
    if (d >= THRESHOLD) parts.push(`낮 ${Math.round(d)}° 높음`)
    else if (d <= -THRESHOLD) parts.push(`낮 ${Math.round(-d)}° 낮음`)
    details.push(`최고 ${Math.round(tmax)}°(평년 ${Math.round(normal.tmax)}°)`)
  }
  if (tmin !== null) {
    const d = tmin - normal.tmin
    if (d >= THRESHOLD) parts.push(`밤 ${Math.round(d)}° 높음`)
    else if (d <= -THRESHOLD) parts.push(`밤 ${Math.round(-d)}° 낮음`)
    details.push(`최저 ${Math.round(tmin)}°(평년 ${Math.round(normal.tmin)}°)`)
  }
  const text = parts.length ? parts.join(' · ') : '평년 수준'
  return { text, detail: `${details.join(', ')} — ${text}`, range }
}

export function normalFor(normals: WeatherNormals | null | undefined, date: string): WeatherNormalDay | null {
  const key = date.replace(/\D/g, '')
  return normals?.days?.find((d) => d.date.replace(/\D/g, '') === key) ?? null
}

/** 판정 카드의 상태 → ORFA UI 상태 4단계.
 *  'watch'(조건 확인)는 행동을 바꿔야 하는 것이 아니라 확인할 것이라 노랑이 아니라 회색 '확인'. */
export function advisoryTone(tone: AdvisoryTone): Tone {
  if (tone === 'risk') return 'danger'
  if (tone === 'watch') return 'info'
  return 'neutral'
}

/** 'YYYYMMDD','HHMM' → '10/2 17시 기준' */
export function baseTimeLabel(date?: string | null, time?: string | null): string {
  if (!date || date.length !== 8 || !time || time.length < 2) return ''
  const minute = time.slice(2, 4)
  return `${Number(date.slice(4, 6))}/${Number(date.slice(6, 8))} ${time.slice(0, 2)}시${minute && minute !== '00' ? ` ${minute}분` : ''}`
}

/** 중기예보 하늘 — 오전·오후가 같으면 하나, 다르면 '구름많음 → 맑음'. */
export function outlookSky(day: WeatherOutlookDay): string {
  const am = (day.sky_am ?? '').replace('구름많음', '구름 많음')
  const pm = (day.sky_pm ?? '').replace('구름많음', '구름 많음')
  if (!am && !pm) return ''
  if (!am || !pm || am === pm) return am || pm
  return `${am} → ${pm}`
}

/** 눈 — 쌓이는 날만 말한다. 연장일은 정도(보통 눈·많은 눈), 그 외는 합계 cm. */
export function snowText(day: WeatherDayItem): string {
  if (day.extended && day.snow_level) return day.snow_level
  const cm = day.sno_total_cm
  if (cm == null || cm <= 0) return ''
  return cm < 1 ? '눈 1cm 미만' : `눈 ${Math.round(cm * 10) / 10}cm`
}

export type AgriFact = { label: string; value: string; unit?: string; hint?: string }

/** 농업기상 관측 요약 — 지난 7일 비·토양수분·지온·일사. 값이 없는 칸은 뺀다. */
export function agriFacts(agri: AgriWeatherRecent): AgriFact[] {
  const s = agri.summary
  const facts: AgriFact[] = []
  if (s.rain_total != null) {
    facts.push({ label: '지난 7일 비', value: `${Math.round(s.rain_total * 10) / 10}`, unit: 'mm', hint: s.rain_days ? `${s.rain_days}일 내림` : '내린 날 없음' })
  }
  if (s.soil_moisture != null) {
    const change = s.soil_moisture_change
    facts.push({
      label: '토양수분',
      value: `${Math.round(s.soil_moisture * 10) / 10}`,
      unit: '%',
      hint: change == null ? undefined : Math.abs(change) < 1 ? '7일 전과 비슷' : `7일 전보다 ${Math.abs(Math.round(change * 10) / 10)}%p ${change > 0 ? '높음' : '낮음'}`,
    })
  }
  if (s.soil_temp != null) facts.push({ label: '땅속 온도', value: `${Math.round(s.soil_temp * 10) / 10}`, unit: '°' })
  if (s.solar_avg != null) facts.push({ label: '하루 일사량', value: `${s.solar_avg}`, unit: 'MJ/㎡', hint: '7일 평균' })
  return facts
}
