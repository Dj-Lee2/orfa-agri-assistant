// 기간 기상 그래프의 자리 계산 — 화면 SVG(PeriodChart)와 그림 내보내기(canvas)가 같은 좌표를 쓴다.
// 보기 '기온'(기본, 2026-10 시안 A 채택): 강수량 = 막대(오른쪽 눈금, mm), 최고~최저 = 옅은 띠, 평균 = 굵은 선, 평년 최고~최저 = 회색 띠.
// 보기 '평년 편차'(시안 C): 위 = 평균 기온 − 평년 평균 막대(높음 주황·낮음 파랑), 아래 = 강수 막대. 결측이 있는 날은 끊는다.
// 적산온도·누적 강수량은 크기가 달라(수천 ℃·일, 수백~천 mm) 아래 둘째 칸에 따로 그린다(같은 가로축).
import { niceTicks, type PeriodBucket, type PeriodUnit } from './weather-period'

export type SeriesKey = 'rain' | 'tmax' | 'tavg' | 'tmin' | 'normal' | 'normalAvg' | 'gdd' | 'rainCum' | 'prev'
export type SeriesOn = Record<SeriesKey, boolean>

export const SERIES_LABEL: Record<SeriesKey, string> = {
  rain: '강수량',
  tmax: '최고 기온',
  tavg: '평균 기온',
  tmin: '최저 기온',
  normal: '평년 최고·최저',
  normalAvg: '평년 기온',
  gdd: '적산온도',
  rainCum: '누적 강수량',
  prev: '작년 같은 기간',
}

/** 색은 사이트 토큰 이름 — 화면은 var(), 그림 내보내기는 계산된 값으로 바꿔 쓴다 */
export const SERIES_TOKEN: Record<SeriesKey, string> = {
  rain: '--orfa-chart-rain',
  tmax: '--orfa-sun',
  tavg: '--orfa-ink',
  tmin: '--orfa-rain',
  normal: '--orfa-muted',
  // 평년 평균 = 자홍 점선(검정 평균 기온 선·주황 띠·파랑 강수 어느 것과도 겹치지 않는 색, 2026-10 형님이 시안 6색 중 선택)
  normalAvg: '--orfa-normal-avg',
  gdd: '--orfa-warning',
  rainCum: '--orfa-rain',
  prev: '--orfa-muted',
}

/** 둘째 칸(누적)을 그릴지 */
export const cumOn = (on: SeriesOn) => on.gdd || on.rainCum

/** 범례 표시 모양 — 그래프의 막대·선과 같게(dash = 평년 점선, dot = 작년 짧은 점선) */
export type LegendMark = 'bar' | 'line' | 'thick' | 'dash' | 'dot' | 'area'
export type LegendItem = { id: string; label: string; color: SeriesKey; mark: LegendMark; panel: 'main' | 'cum' }

/** 위 칸 보기 — 기온(띠·선) 또는 평년 편차(막대) */
export type ChartView = 'temp' | 'anomaly'

/** 최고·최저를 둘 다 켜면 띠 하나로 그린다(하나만 켜면 그 선) */
export const tempBandOn = (on: SeriesOn) => on.tmax && on.tmin

/** 켠 항목이 그린 모양 하나하나를 범례로 — 띠는 띠로, 작년은 켠 칸마다 한 선. 화면과 그림(PNG)이 같이 쓴다. */
export function legendItems(on: SeriesOn, opts: { base: number; prevYear?: string; view?: ChartView; normalPeriod?: string }): LegendItem[] {
  const prev = `작년${opts.prevYear ? `(${opts.prevYear})` : ''}`
  // 평년 항목에는 평년 기간을 붙인다 — '평년 기온(1991-2020)'
  const per = opts.normalPeriod ? `(${opts.normalPeriod})` : ''
  const band = tempBandOn(on)
  const main: (LegendItem | false)[] = opts.view === 'anomaly'
    ? [
        { id: 'warm', label: `평년 기온${per}보다 높음`, color: 'tmax', mark: 'bar', panel: 'main' },
        { id: 'cold', label: `평년 기온${per}보다 낮음`, color: 'tmin', mark: 'bar', panel: 'main' },
        on.rain && { id: 'rain', label: '강수량', color: 'rain', mark: 'bar', panel: 'main' },
      ]
    : [
        on.rain && { id: 'rain', label: '강수량', color: 'rain', mark: 'bar', panel: 'main' },
        band && { id: 'tempBand', label: '최고~최저 범위', color: 'tmax', mark: 'area', panel: 'main' },
        !band && on.tmax && { id: 'tmax', label: '최고 기온', color: 'tmax', mark: 'line', panel: 'main' },
        on.tavg && { id: 'tavg', label: '평균 기온', color: 'tavg', mark: 'line', panel: 'main' },
        !band && on.tmin && { id: 'tmin', label: '최저 기온', color: 'tmin', mark: 'line', panel: 'main' },
        on.normal && { id: 'normalBand', label: `평년 최고~최저 범위${per}`, color: 'normal', mark: 'area', panel: 'main' },
        on.normalAvg && { id: 'normalAvg', label: `평년 기온${per}`, color: 'normalAvg', mark: 'dash', panel: 'main' },
        on.prev && { id: 'prevTavg', label: `${prev} 평균 기온`, color: 'prev', mark: 'dot', panel: 'main' },
      ]
  const items: (LegendItem | false)[] = [
    ...main,
    on.gdd && { id: 'gdd', label: `적산온도(기준 ${opts.base}℃)`, color: 'gdd', mark: 'thick', panel: 'cum' },
    on.prev && on.gdd && { id: 'prevGdd', label: `${prev} 적산온도`, color: 'gdd', mark: 'dot', panel: 'cum' },
    on.rainCum && { id: 'rainCum', label: '누적 강수량', color: 'rainCum', mark: 'line', panel: 'cum' },
    on.prev && on.rainCum && { id: 'prevRainCum', label: `${prev} 누적 강수량`, color: 'rainCum', mark: 'dot', panel: 'cum' },
  ]
  return items.filter((x): x is LegendItem => Boolean(x))
}

export type Pad = { top: number; right: number; bottom: number; left: number }

export type Geometry = {
  width: number
  height: number
  pad: Pad
  band: number
  barWidth: number
  x: (i: number) => number
  yTemp: (v: number) => number
  yRain: (v: number) => number
  tempTicks: number[]
  rainTicks: number[]
  xTicks: { i: number; label: string }[]
  paths: Partial<Record<'tmax' | 'tavg' | 'tmin' | 'normalMax' | 'normalMin' | 'normalAvg' | 'prevTavg', string>>
  /** 칠하는 띠 — 최고~최저(둘 다 켰을 때), 평년 최고~최저 */
  areas: Partial<Record<'temp' | 'normal', string>>
  bars: { i: number; x: number; y: number; w: number; h: number }[]
}

const MONTHS = (date: string) => Number(date.slice(5, 7))

function xTicks(buckets: PeriodBucket[], unit: PeriodUnit, band: number): { i: number; label: string }[] {
  if (!buckets.length) return []
  const multiYear = buckets[0].start.slice(0, 4) !== buckets[buckets.length - 1].end.slice(0, 4)
  const monthStarts: { i: number; label: string }[] = []
  buckets.forEach((b, i) => {
    const first = i === 0 || buckets[i - 1].start.slice(0, 7) !== b.start.slice(0, 7)
    if (!first) return
    const m = MONTHS(b.start)
    monthStarts.push({ i, label: multiYear && (m === 1 || i === 0) ? `${b.start.slice(2, 4)}.${m}월` : `${m}월` })
  })
  if (unit === 'day' && buckets.length <= 62) {
    // 두 달 이하는 날짜로 — 칸이 좁으면 건너뛴다
    const step = Math.max(1, Math.ceil(46 / band))
    const nice = [1, 2, 3, 5, 7, 10, 14].find((s) => s >= step) ?? step
    return buckets.map((b, i) => ({ i, label: b.label })).filter((_, i) => i % nice === 0)
  }
  // 달 머리만, 칸이 좁으면 분기(1·4·7·10월)·반기·해마다 — 2달 간격은 홀수 달만 남아 10월 같은 분기 달이 빠져 쓰지 않는다
  const perMonth = unit === 'day' ? 30.4 : unit === 'dekad' ? 3 : 1
  const monthPx = perMonth * band
  const minGap = multiYear ? 54 : 34
  const every = [1, 3, 6, 12].find((n) => n * monthPx >= minGap) ?? 12
  const picked = monthStarts.filter((t) => (MONTHS(buckets[t.i].start) - 1) % every === 0)
  // 마지막 달(조회 끝 달)은 앞 눈금과 자리가 되면 늘 적는다 — 어디까지인지 보이게
  const last = monthStarts[monthStarts.length - 1]
  const prev = picked[picked.length - 1]
  if (last && prev && last.i !== prev.i && (last.i - prev.i) * band >= minGap) picked.push(last)
  return picked
}

/** 0부터 hi를 덮는 눈금 steps칸(1·2·2.5·5×10^n 간격) — 다른 축 격자선과 높이를 맞출 때 */
export function alignedTicks(hi: number, steps: number): number[] {
  const n = Math.max(1, steps)
  const raw = Math.max(hi, 1e-6) / n
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((x) => x * mag).find((x) => x >= raw - 1e-9) ?? 10 * mag
  return Array.from({ length: n + 1 }, (_, i) => Math.round(i * step * 1000) / 1000)
}

function linePath(values: (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  let d = ''
  let pen = false
  values.forEach((v, i) => {
    if (v == null) {
      pen = false
      return
    }
    d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`
    pen = true
  })
  return d
}

/** 두 값 사이를 칠하는 면 — 둘 다 있는 구간마다 따로 닫는다(결측에서 끊김) */
export function areaPath(top: (number | null)[], bottom: (number | null)[], x: (i: number) => number, y: (v: number) => number): string {
  let d = ''
  let run: number[] = []
  const flush = () => {
    if (run.length) {
      d += `M${run.map((i) => `${x(i).toFixed(1)},${y(top[i] as number).toFixed(1)}`).join('L')}`
      d += `L${[...run].reverse().map((i) => `${x(i).toFixed(1)},${y(bottom[i] as number).toFixed(1)}`).join('L')}Z`
    }
    run = []
  }
  top.forEach((t, i) => (t != null && bottom[i] != null ? run.push(i) : flush()))
  flush()
  return d
}

export function chartGeometry(buckets: PeriodBucket[], unit: PeriodUnit, on: SeriesOn, width: number, height: number, pad: Pad): Geometry {
  const n = Math.max(1, buckets.length)
  const plotW = Math.max(10, width - pad.left - pad.right)
  const plotH = Math.max(10, height - pad.top - pad.bottom)
  const band = plotW / n
  const x = (i: number) => pad.left + band * (i + 0.5)

  const temps: number[] = []
  for (const b of buckets) {
    for (const k of ['tmax', 'tavg', 'tmin'] as const) if (on[k] && b[k] != null) temps.push(b[k] as number)
    if (on.normal) {
      if (b.normalMax != null) temps.push(b.normalMax)
      if (b.normalMin != null) temps.push(b.normalMin)
    }
    if (on.normalAvg && b.normalAvg != null) temps.push(b.normalAvg)
    if (on.prev && b.prev?.tavg != null) temps.push(b.prev.tavg)
  }
  if (!temps.length) for (const b of buckets) for (const k of ['tmax', 'tmin'] as const) if (b[k] != null) temps.push(b[k] as number)
  const tLo = temps.length ? Math.min(...temps) : 0
  const tHi = temps.length ? Math.max(...temps) : 30
  const tempTicks = niceTicks(tLo, tHi, 5)
  const t0 = tempTicks[0]
  const t1 = tempTicks[tempTicks.length - 1]
  const yTemp = (v: number) => pad.top + plotH * (1 - (v - t0) / (t1 - t0 || 1))

  // 강수 눈금은 기온 격자선과 같은 높이에 오도록 칸 수를 맞춘다(맨 아래 격자 = 0mm)
  const rains = buckets.map((b) => b.rain ?? 0)
  const rHi = Math.max(unit === 'day' ? 10 : unit === 'dekad' ? 40 : 100, ...rains)
  const rainTicks = alignedTicks(rHi, tempTicks.length - 1)
  const r1 = rainTicks[rainTicks.length - 1]
  const yRain = (v: number) => pad.top + plotH * (1 - v / (r1 || 1))

  const barWidth = Math.max(1, Math.min(band * (band > 6 ? 0.68 : 0.82), 28))
  const bars = on.rain
    ? buckets.flatMap((b, i) => (b.rain && b.rain > 0 ? [{ i, x: x(i) - barWidth / 2, y: yRain(b.rain), w: barWidth, h: Math.max(0.5, yRain(0) - yRain(b.rain)) }] : []))
    : []

  const paths: Geometry['paths'] = {}
  for (const k of ['tmax', 'tavg', 'tmin'] as const) if (on[k]) paths[k] = linePath(buckets.map((b) => b[k]), x, yTemp)
  if (on.normal) {
    paths.normalMax = linePath(buckets.map((b) => b.normalMax), x, yTemp)
    paths.normalMin = linePath(buckets.map((b) => b.normalMin), x, yTemp)
  }
  if (on.normalAvg) paths.normalAvg = linePath(buckets.map((b) => b.normalAvg), x, yTemp)
  if (on.prev) paths.prevTavg = linePath(buckets.map((b) => b.prev?.tavg ?? null), x, yTemp)
  const areas: Geometry['areas'] = {}
  if (tempBandOn(on)) areas.temp = areaPath(buckets.map((b) => b.tmax), buckets.map((b) => b.tmin), x, yTemp)
  if (on.normal) areas.normal = areaPath(buckets.map((b) => b.normalMax), buckets.map((b) => b.normalMin), x, yTemp)
  return { width, height, pad, band, barWidth, x, yTemp, yRain, tempTicks, rainTicks, xTicks: xTicks(buckets, unit, band), paths, areas, bars }
}

/** 평균 기온 − 평년 평균(구간 평균끼리), 0.1℃ 단위. 둘 중 하나라도 없으면 null */
export const anomalyOf = (b: PeriodBucket) => (b.tavg != null && b.normalAvg != null ? Math.round((b.tavg - b.normalAvg) * 10) / 10 : null)

export type AnomalyGeometry = {
  x: (i: number) => number
  band: number
  /** 위 칸(편차) 아래 끝 = 아래 칸(강수) 경계 */
  split: number
  rainTop: number
  bottom: number
  yA: (v: number) => number
  aTicks: number[]
  yR: (v: number) => number
  rTicks: number[]
  bars: { i: number; x: number; y: number; w: number; h: number; warm: boolean }[]
  rainBars: { i: number; x: number; y: number; w: number; h: number }[]
  xTicks: { i: number; label: string }[]
  has: boolean
}

/** 보기 '평년 편차' — 위 62%에 편차 막대(0선 기준), 아래에 강수 막대(왼쪽 눈금) */
export function anomalyGeometry(buckets: PeriodBucket[], unit: PeriodUnit, on: SeriesOn, width: number, height: number, pad: Pad, gap = 38): AnomalyGeometry {
  const n = Math.max(1, buckets.length)
  const plotW = Math.max(10, width - pad.left - pad.right)
  const band = plotW / n
  const x = (i: number) => pad.left + band * (i + 0.5)
  const bottom = height - pad.bottom
  const withRain = on.rain
  const split = withRain ? pad.top + Math.round((bottom - pad.top) * 0.62) : bottom
  const rainTop = split + gap
  const values = buckets.map(anomalyOf)
  const m = Math.max(1, ...values.map((a) => Math.abs(a ?? 0)))
  const aTicks = niceTicks(-m, m, 4)
  const a0 = aTicks[0]
  const a1 = aTicks[aTicks.length - 1]
  const yA = (v: number) => pad.top + (split - pad.top) * (1 - (v - a0) / (a1 - a0 || 1))
  const w = Math.max(1, Math.min(band * (band > 6 ? 0.68 : 0.82), 28))
  const bars = values.flatMap((a, i) => (a == null || a === 0 ? [] : [{ i, x: x(i) - w / 2, y: a > 0 ? yA(a) : yA(0), w, h: Math.max(0.5, Math.abs(yA(a) - yA(0))), warm: a > 0 }]))
  const rains = buckets.map((b) => b.rain ?? 0)
  const rTicks = withRain ? niceTicks(0, Math.max(unit === 'day' ? 10 : unit === 'dekad' ? 40 : 100, ...rains), 3) : []
  const r1 = rTicks[rTicks.length - 1] || 1
  const yR = (v: number) => bottom - (bottom - rainTop) * (v / r1)
  const rainBars = withRain ? buckets.flatMap((b, i) => (b.rain && b.rain > 0 ? [{ i, x: x(i) - w / 2, y: yR(b.rain), w, h: Math.max(0.5, bottom - yR(b.rain)) }] : [])) : []
  return { x, band, split, rainTop, bottom, yA, aTicks, yR, rTicks, bars, rainBars, xTicks: xTicks(buckets, unit, band), has: values.some((a) => a != null) }
}

export type CumGeometry = {
  x: (i: number) => number
  band: number
  pad: Pad
  height: number
  /** 왼쪽 눈금(적산온도, 꺼져 있으면 누적 강수) */
  leftTicks: number[]
  rightTicks: number[]
  yLeft: (v: number) => number
  yRight: (v: number) => number
  left: 'gdd' | 'rainCum'
  right: 'rainCum' | null
  xTicks: { i: number; label: string }[]
  paths: Partial<Record<'gdd' | 'rainCum' | 'prevGdd' | 'prevRainCum', string>>
}

/** 둘째 칸 — 적산온도(왼쪽 ℃·일)·누적 강수량(오른쪽 mm). 하나만 켜면 그 값이 왼쪽 눈금. */
export function cumGeometry(buckets: PeriodBucket[], unit: PeriodUnit, on: SeriesOn, width: number, height: number, pad: Pad): CumGeometry {
  const n = Math.max(1, buckets.length)
  const plotW = Math.max(10, width - pad.left - pad.right)
  const plotH = Math.max(10, height - pad.top - pad.bottom)
  const band = plotW / n
  const x = (i: number) => pad.left + band * (i + 0.5)
  const max = (k: 'gdd' | 'rainCum') => Math.max(0, ...buckets.map((b) => Math.max(b[k] ?? 0, on.prev ? (b.prev?.[k] ?? 0) : 0)))
  const left: 'gdd' | 'rainCum' = on.gdd ? 'gdd' : 'rainCum'
  const right: 'rainCum' | null = on.gdd && on.rainCum ? 'rainCum' : null
  const leftTicks = niceTicks(0, Math.max(left === 'gdd' ? 100 : 10, max(left)), 4)
  const rightTicks = right ? alignedTicks(Math.max(10, max(right)), leftTicks.length - 1) : []
  const scale = (ticks: number[]) => (v: number) => pad.top + plotH * (1 - v / (ticks[ticks.length - 1] || 1))
  const yLeft = scale(leftTicks)
  const yRight = right ? scale(rightTicks) : yLeft
  const paths: CumGeometry['paths'] = {}
  if (on.gdd) paths.gdd = linePath(buckets.map((b) => b.gdd), x, yLeft)
  if (on.rainCum) paths.rainCum = linePath(buckets.map((b) => b.rainCum), x, right ? yRight : yLeft)
  if (on.prev && on.gdd) paths.prevGdd = linePath(buckets.map((b) => b.prev?.gdd ?? null), x, yLeft)
  if (on.prev && on.rainCum) paths.prevRainCum = linePath(buckets.map((b) => b.prev?.rainCum ?? null), x, right ? yRight : yLeft)
  return { x, band, pad, height, leftTicks, rightTicks, yLeft, yRight, left, right, xTicks: xTicks(buckets, unit, band), paths }
}

export type ExportText = {
  legend: LegendItem[]
}

export type PngColors = Record<SeriesKey | 'ink' | 'muted' | 'line', string>

/** 흑백 그림 — 색 대신 회색 농도·선 모양으로 가른다(흑백 인쇄 보고서·학위논문용) */
export const MONO_COLORS: PngColors = {
  rain: '#a6a6a6', tmax: '#000000', tavg: '#000000', tmin: '#000000', normal: '#000000', normalAvg: '#404040',
  gdd: '#000000', rainCum: '#000000', prev: '#555555', ink: '#000000', muted: '#333333', line: '#d4d4d4',
}

/** 선 모양 — 흑백이면 최저 기온·누적 강수를 점선으로 바꿔 색 없이도 가른다 */
function dashOf(key: string, mono: boolean): number[] {
  if (key === 'normalAvg') return mono ? [12, 5, 2, 5] : [10, 8]
  if (key === 'prev' || key === 'prevTavg' || key === 'prevGdd' || key === 'prevRainCum') return [4, 5]
  if (mono && (key === 'tmin' || key === 'rainCum')) return [9, 5]
  return []
}

/** 보고서·발표 자료·논문에 붙일 그림(PNG) — 흰 바탕, 범례·축 이름·그래프만(제목·기간·출처 줄은 넣지 않는다 —
 *  받는 사람이 자기 문서에서 그림 제목·주석을 단다, 2026-10 형님 요청. 출처는 화면 아래와 CSV 머리에 있다).
 *  1600×820(적산온도·누적 강수를 켜면 1600×1160) 배치를 scale배 해상도로 그린다(기본 2배). */
export async function renderPng(
  buckets: PeriodBucket[],
  unit: PeriodUnit,
  on: SeriesOn,
  text: ExportText & { gddLabel?: string },
  baseColors: PngColors,
  fontFamily: string,
  opts: { view?: ChartView; mono?: boolean; scale?: number } = {},
): Promise<Blob> {
  const view = opts.view ?? 'temp'
  const mono = Boolean(opts.mono)
  const scale = opts.scale ?? 2
  const colors = mono ? MONO_COLORS : baseColors
  const both = cumOn(on)
  const W = 1600
  const H = both ? 1160 : 820
  const canvas = document.createElement('canvas')
  canvas.width = W * scale
  canvas.height = H * scale
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  ctx.scale(scale, scale)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, W, H)
  const font = (size: number, weight = 400) => `${weight} ${size}px ${fontFamily}`
  const fillArea = (d: string | undefined, color: string, alpha: number) => {
    if (!d) return
    ctx.save()
    ctx.globalAlpha = alpha
    ctx.fillStyle = color
    ctx.fill(new Path2D(d))
    ctx.restore()
  }

  ctx.textBaseline = 'alphabetic'

  // 범례 — 넘치면 다음 줄로(그래프는 범례 아래에서 시작)
  let lx = 64
  let ly = 56
  ctx.font = font(22)
  for (const item of text.legend) {
    const wide = item.mark === 'bar' ? 30 : 40
    const need = wide + ctx.measureText(item.label).width
    if (lx > 64 && lx + need > W - 64) {
      lx = 64
      ly += 36
    }
    const color = colors[item.color]
    if (item.mark === 'bar') {
      ctx.fillStyle = mono && item.id === 'cold' ? '#d0d0d0' : mono && item.id === 'warm' ? '#404040' : color
      ctx.fillRect(lx, ly - 15, 22, 18)
    } else if (item.mark === 'area') {
      ctx.save()
      ctx.globalAlpha = item.color === 'normal' ? (mono ? 0.1 : 0.16) : mono ? 0.16 : 0.22
      ctx.fillStyle = item.color === 'normal' ? colors.normal : colors.tmax
      ctx.fillRect(lx, ly - 17, 30, 20)
      ctx.restore()
      if (item.color !== 'normal') {
        ctx.lineWidth = 1.5
        ctx.strokeStyle = colors.tmax
        ctx.beginPath(); ctx.moveTo(lx, ly - 17); ctx.lineTo(lx + 30, ly - 17); ctx.stroke()
        ctx.strokeStyle = colors.tmin
        ctx.setLineDash(dashOf('tmin', mono))
        ctx.beginPath(); ctx.moveTo(lx, ly + 3); ctx.lineTo(lx + 30, ly + 3); ctx.stroke()
        ctx.setLineDash([])
      }
    } else {
      ctx.strokeStyle = color
      ctx.lineWidth = item.mark === 'thick' ? 4 : 3
      ctx.setLineDash(item.mark === 'dot' ? [4, 5] : dashOf(item.id, mono).length ? dashOf(item.id, mono) : item.mark === 'dash' ? [8, 6] : [])
      ctx.beginPath()
      ctx.moveTo(lx, ly - 6)
      ctx.lineTo(lx + 30, ly - 6)
      ctx.stroke()
      ctx.setLineDash([])
    }
    lx += wide
    ctx.fillStyle = colors.ink
    ctx.fillText(item.label, lx, ly)
    lx += ctx.measureText(item.label).width + 36
  }

  const L = 120
  const R = 120
  const mainTop = ly + 40
  const mainBottom = both ? 620 : H - 80
  const pad = { top: mainTop, right: R, bottom: H - mainBottom, left: L }
  const g = chartGeometry(buckets, unit, on, W, H, pad)
  const sideTitle = (label: string, x: number, y: number, rot: number, color = colors.ink) => {
    ctx.save()
    ctx.fillStyle = color
    ctx.translate(x, y)
    ctx.rotate(rot)
    ctx.textAlign = 'center'
    ctx.fillText(label, 0, 0)
    ctx.restore()
  }
  const grid = (ticks: number[], y: (v: number) => number, right: number[] | null, yr: (v: number) => number, rightColor: string) => {
    ctx.font = font(22)
    ctx.lineWidth = 1
    for (const t of ticks) {
      ctx.strokeStyle = colors.line
      ctx.beginPath()
      ctx.moveTo(L, y(t))
      ctx.lineTo(W - R, y(t))
      ctx.stroke()
      ctx.fillStyle = colors.ink
      ctx.textAlign = 'right'
      ctx.fillText(t.toLocaleString('ko-KR'), L - 14, y(t) + 8)
    }
    ctx.textAlign = 'left'
    ctx.fillStyle = rightColor
    for (const r of right ?? []) ctx.fillText(r.toLocaleString('ko-KR'), W - R + 14, yr(r) + 8)
  }
  const stroke = (d: string | undefined, color: string, width: number, dash: number[] = []) => {
    if (!d) return
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.lineJoin = 'round'
    ctx.setLineDash(dash)
    ctx.stroke(new Path2D(d))
    ctx.setLineDash([])
  }
  const xAxis = (bottom: number, ticks: { i: number; label: string }[], x: (i: number) => number, band: number) => {
    ctx.strokeStyle = colors.ink
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(L, bottom)
    ctx.lineTo(W - R, bottom)
    ctx.stroke()
    ctx.fillStyle = colors.ink
    ctx.font = font(22)
    ctx.textAlign = 'center'
    for (const t of ticks) {
      const px = unit === 'day' && buckets.length > 62 ? x(t.i) - band / 2 : x(t.i)
      ctx.beginPath()
      ctx.moveTo(px, bottom)
      ctx.lineTo(px, bottom + 8)
      ctx.stroke()
      ctx.fillText(t.label, px, bottom + 38)
    }
    ctx.textAlign = 'left'
  }

  if (view === 'anomaly') {
    // 위 칸: 평년 편차 막대, 아래: 강수 막대
    const a = anomalyGeometry(buckets, unit, on, W, H, pad, 64)
    grid(a.aTicks, a.yA, null, a.yA, colors.ink)
    ctx.strokeStyle = colors.ink
    ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.moveTo(L, a.yA(0)); ctx.lineTo(W - R, a.yA(0)); ctx.stroke()
    for (const bar of a.bars) {
      ctx.fillStyle = mono ? (bar.warm ? '#404040' : '#d0d0d0') : bar.warm ? colors.tmax : colors.tmin
      ctx.fillRect(bar.x, bar.y, bar.w, bar.h)
      if (mono && !bar.warm && bar.w > 3) { ctx.strokeStyle = '#000'; ctx.lineWidth = 0.75; ctx.strokeRect(bar.x, bar.y, bar.w, bar.h) }
    }
    ctx.font = font(22)
    sideTitle('평년 기온과의 차 (℃)', 34, (mainTop + a.split) / 2, -Math.PI / 2)
    if (on.rain) {
      grid(a.rTicks, a.yR, null, a.yR, colors.ink)
      ctx.fillStyle = colors.rain
      for (const bar of a.rainBars) ctx.fillRect(bar.x, bar.y, bar.w, bar.h)
      ctx.font = font(22)
      sideTitle('강수량 (mm)', 34, (a.rainTop + a.bottom) / 2, -Math.PI / 2)
    }
    xAxis(mainBottom, a.xTicks, a.x, a.band)
  } else {
    // 위 칸: 평년 띠 → 강수 막대 → 최고~최저 띠 → 평년 평균·작년·평균 기온 선
    grid(g.tempTicks, g.yTemp, on.rain ? g.rainTicks : null, g.yRain, colors.ink)
    ctx.font = font(22)
    sideTitle('기온 (℃)', 34, (mainTop + mainBottom) / 2, -Math.PI / 2)
    if (on.rain) sideTitle('강수량 (mm)', W - 28, (mainTop + mainBottom) / 2, Math.PI / 2)
    fillArea(g.areas.normal, colors.normal, mono ? 0.1 : 0.14)
    ctx.fillStyle = colors.rain
    for (const bar of g.bars) ctx.fillRect(bar.x, bar.y, bar.w, bar.h)
    fillArea(g.areas.temp, colors.tmax, mono ? 0.14 : 0.17)
    if (g.areas.temp) {
      stroke(g.paths.tmax, colors.tmax, mono ? 1.5 : 1.25)
      stroke(g.paths.tmin, colors.tmin, mono ? 1.5 : 1.25, dashOf('tmin', mono))
    } else {
      stroke(g.paths.tmax, colors.tmax, 2.5)
      stroke(g.paths.tmin, colors.tmin, 2.5, dashOf('tmin', mono))
    }
    stroke(g.paths.prevTavg, colors.prev, 2.5, dashOf('prev', mono))
    // 화면(1.5px)과 같은 느낌으로 — 받은 그림(2배)에서 4px
    stroke(g.paths.tavg, colors.tavg, 2)
    // 평년 평균 점선은 흰 테두리를 둘러 검정 평균 기온 선과 겹쳐도 보이게(화면과 같게) — 평균 기온 선 위에 그린다
    ctx.save()
    ctx.shadowColor = '#ffffff'
    ctx.shadowBlur = 4
    stroke(g.paths.normalAvg, colors.normalAvg, 2.5, dashOf('normalAvg', mono))
    stroke(g.paths.normalAvg, colors.normalAvg, 2.5, dashOf('normalAvg', mono))
    ctx.restore()
    xAxis(mainBottom, g.xTicks, g.x, g.band)
  }

  // 아래 칸: 적산온도·누적 강수
  if (both) {
    const top = 710
    const bottom = H - 80
    const c = cumGeometry(buckets, unit, on, W, H, { top, right: R, bottom: H - bottom, left: L })
    grid(c.leftTicks, c.yLeft, c.right ? c.rightTicks : null, c.yRight, colors.ink)
    ctx.font = font(22)
    sideTitle(c.left === 'gdd' ? (text.gddLabel ?? '적산온도 (℃·일)') : '누적 강수량 (mm)', 34, (top + bottom) / 2, -Math.PI / 2)
    if (c.right) sideTitle('누적 강수량 (mm)', W - 28, (top + bottom) / 2, Math.PI / 2)
    stroke(c.paths.prevRainCum, colors.rainCum, 2.5, [4, 5])
    stroke(c.paths.prevGdd, colors.gdd, 3, [4, 5])
    stroke(c.paths.rainCum, colors.rainCum, 3, dashOf('rainCum', mono))
    stroke(c.paths.gdd, colors.gdd, 4)
    xAxis(bottom, c.xTicks, c.x, c.band)
  }

  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('toBlob'))), 'image/png'))
}

export function downloadBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}
