// 기간 기상 그래프 — 일자료 묶기(일·순·월), 요약 숫자, CSV. 화면(PeriodView)과 그림 내보내기가 같이 쓴다.
// 결측은 0으로 채우지 않는다: 묶음 값은 관측된 날만으로 내고, 빈 날 수를 함께 센다.

export type PeriodSource = 'agri' | 'asos' | 'national'
/** 평년 기간 — wmo = 기상청 공식 1991–2020, recent30 = 최근 30년 1996–2025 */
export type NormalsWindow = 'wmo' | 'recent30'
export const NORMALS_WINDOW_LABEL: Record<NormalsWindow, string> = { wmo: '1991–2020 (기상청 공식)', recent30: '1996–2025 (최근 30년)' }
export type PeriodUnit = 'day' | 'dekad' | 'month'

export type PeriodDay = { date: string; tavg: number | null; tmax: number | null; tmin: number | null; rain: number | null; /** 전국 평균만: 0.1mm 이상 비가 온 지점 비율(0~1) */ wet?: number | null }

export type PeriodStation = { source: PeriodSource; id: string; name: string; distance_km?: number; lat?: number; lon?: number; height_m?: number; /** 전국 평균에 실제로 쓴 지점 수 */ station_count?: number }

export type PeriodStations = { agri: PeriodStation[]; asos: PeriodStation[]; national?: PeriodStation[]; asos_all: PeriodStation[] }

/** values: 날짜 → [평년 최고, 평년 최저, 평년 평균(일평균 기온의 평년, 없으면 null)] */
export type PeriodNormals = { station: string; stn_id: string; period: string; window?: NormalsWindow; station_count?: number; values: Record<string, [number, number, (number | null)?]> }

/** 평년 평균 기온이 하루라도 있는지(옛 응답·평년 평균이 없는 지점은 없음) */
export const hasNormalMean = (normals?: PeriodNormals | null) => Boolean(normals && Object.values(normals.values).some((v) => v[2] != null))

export type PeriodResult = {
  status: 'ok'
  source_label: string
  station: PeriodStation
  start: string
  end: string
  days: PeriodDay[]
  missing: Record<'tavg' | 'tmax' | 'tmin' | 'rain', number>
  normals: PeriodNormals | null
  /** 고를 수 있는 평년 기간(서버에 자료가 있는 것) */
  normals_windows?: NormalsWindow[]
}

export type PeriodBucket = {
  key: string
  /** 그래프 아래 짧은 이름(일 = 3/1, 순 = 3월 상순, 월 = 2025-03) */
  label: string
  start: string
  end: string
  days: number
  tavg: number | null
  tmax: number | null
  tmin: number | null
  /** 그 묶음의 강수 합(관측된 날만) */
  rain: number | null
  /** 강수 결측 날 수 — 합이 실제보다 작을 수 있다는 표시 */
  rainMissing: number
  normalMax: number | null
  normalMin: number | null
  normalAvg: number | null
  /** 기간 처음부터 이 구간 끝까지의 적산온도(℃·일) */
  gdd: number | null
  /** 기간 처음부터 이 구간 끝까지의 누적 강수량(mm) */
  rainCum: number | null
  /** 작년 같은 기간(같은 지점, 같은 달·날)의 같은 구간 값 — 켰을 때만 */
  prev: PrevValues | null
}

export type PrevValues = { tavg: number | null; tmax: number | null; tmin: number | null; rain: number | null; gdd: number | null; rainCum: number | null }

export const UNIT_LABEL: Record<PeriodUnit, string> = { day: '일', dekad: '순(10일)', month: '월' }
/** 적산온도 기준온도 고르기 — 0℃(일반 적산온도), 5℃(맥류·월동작물), 10℃(벼·옥수수·과채류). 그 밖의 값은 직접 넣는다(0~25℃). */
export const GDD_BASES = [0, 5, 10] as const
export type GddBase = number
export const GDD_BASE_MIN = 0
export const GDD_BASE_MAX = 25
/** 직접 넣은 기준온도를 0.5℃ 단위, 0~25℃로 맞춘다. 숫자가 아니면 null. */
export function cleanBase(value: string | number): number | null {
  const n = typeof value === 'number' ? value : Number(String(value).replace(',', '.').trim())
  if (!Number.isFinite(n) || String(value).trim() === '') return null
  return Math.min(GDD_BASE_MAX, Math.max(GDD_BASE_MIN, Math.round(n * 2) / 2))
}
export const MAX_PERIOD_DAYS = 366 * 3

const round1 = (v: number) => Math.round(v * 10) / 10
const mean = (values: number[]) => (values.length ? round1(values.reduce((a, b) => a + b, 0) / values.length) : null)
const nums = (values: (number | null | undefined)[]) => values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))

export function daysBetween(start: string, end: string): number {
  const a = Date.parse(`${start}T00:00:00Z`)
  const b = Date.parse(`${end}T00:00:00Z`)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0
  return Math.round((b - a) / 86_400_000) + 1
}

/** 기간 길이에 맞는 기본 단위 — 1년 이하 일, 3년 이하 순 */
export function defaultUnit(dayCount: number): PeriodUnit {
  if (dayCount <= 366) return 'day'
  return 'dekad'
}

function bucketKey(date: string, unit: PeriodUnit): { key: string; label: string } {
  const [y, m, d] = date.split('-').map(Number)
  if (unit === 'day') return { key: date, label: `${m}/${d}` }
  if (unit === 'month') return { key: `${y}-${String(m).padStart(2, '0')}`, label: `${y}.${String(m).padStart(2, '0')}` }
  const part = d <= 10 ? 0 : d <= 20 ? 1 : 2
  return { key: `${y}-${String(m).padStart(2, '0')}-${part}`, label: `${m}월 ${['상', '중', '하'][part]}순` }
}

/**
 * 날마다 기간 처음부터의 누적값. 적산온도 = Σ max(0, 일평균 기온 − 기준온도).
 * 평균 기온이 결측인 날은 더하지 않고(그날 값은 직전 누적 그대로) gddMissing으로 센다 — 0으로 채운 것처럼 보이지 않게.
 */
export function cumulative(days: PeriodDay[], base: GddBase): { gdd: (number | null)[]; rainCum: (number | null)[]; gddMissing: number; rainMissing: number } {
  let gdd = 0
  let rain = 0
  let seenT = false
  let seenR = false
  let gddMissing = 0
  let rainMissing = 0
  const g: (number | null)[] = []
  const r: (number | null)[] = []
  for (const d of days) {
    if (d.tavg == null) gddMissing += 1
    else {
      gdd += Math.max(0, d.tavg - base)
      seenT = true
    }
    if (d.rain == null) rainMissing += 1
    else {
      rain += d.rain
      seenR = true
    }
    g.push(seenT ? round1(gdd) : null)
    r.push(seenR ? round1(rain) : null)
  }
  return { gdd: g, rainCum: r, gddMissing, rainMissing }
}

/** 한 해 전 같은 날(2/29는 전해 2/28) */
export function prevYearDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number)
  const day = m === 2 && d === 29 ? 28 : d
  return `${y - 1}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

/** 작년 자료를 올해 날짜에 맞춰 놓는다 — 그래프·묶기·누적을 같은 날짜 축으로 계산하려고. 없는 날은 결측. */
export function alignPrevYear(days: PeriodDay[], prevDays: PeriodDay[]): PeriodDay[] {
  const byDate = new Map(prevDays.map((d) => [d.date, d]))
  return days.map((d) => {
    const p = byDate.get(prevYearDate(d.date))
    return { date: d.date, tavg: p?.tavg ?? null, tmax: p?.tmax ?? null, tmin: p?.tmin ?? null, rain: p?.rain ?? null }
  })
}

export function aggregate(days: PeriodDay[], unit: PeriodUnit, normals?: PeriodNormals | null, base: GddBase = 10, prevAligned?: PeriodDay[] | null): PeriodBucket[] {
  const prevBuckets = prevAligned ? new Map(aggregate(prevAligned, unit, null, base).map((b) => [b.key, b])) : null
  const cum = cumulative(days, base)
  const index = new Map(days.map((d, i) => [d.date, i]))
  const groups = new Map<string, { label: string; rows: PeriodDay[] }>()
  for (const row of days) {
    const { key, label } = bucketKey(row.date, unit)
    const group = groups.get(key)
    if (group) group.rows.push(row)
    else groups.set(key, { label, rows: [row] })
  }
  return [...groups.entries()].map(([key, { label, rows }]) => {
    const rain = nums(rows.map((r) => r.rain))
    const nMax = nums(rows.map((r) => normals?.values[r.date]?.[0]))
    const nMin = nums(rows.map((r) => normals?.values[r.date]?.[1]))
    const nAvg = nums(rows.map((r) => normals?.values[r.date]?.[2]))
    return {
      key,
      label,
      start: rows[0].date,
      end: rows[rows.length - 1].date,
      days: rows.length,
      tavg: mean(nums(rows.map((r) => r.tavg))),
      tmax: mean(nums(rows.map((r) => r.tmax))),
      tmin: mean(nums(rows.map((r) => r.tmin))),
      rain: rain.length ? round1(rain.reduce((a, b) => a + b, 0)) : null,
      rainMissing: rows.length - rain.length,
      normalMax: mean(nMax),
      normalMin: mean(nMin),
      normalAvg: mean(nAvg),
      gdd: cum.gdd[index.get(rows[rows.length - 1].date) ?? 0] ?? null,
      rainCum: cum.rainCum[index.get(rows[rows.length - 1].date) ?? 0] ?? null,
      prev: prevBuckets ? pickPrev(prevBuckets.get(key)) : null,
    }
  })
}

function pickPrev(b: PeriodBucket | undefined): PrevValues | null {
  if (!b) return null
  return { tavg: b.tavg, tmax: b.tmax, tmin: b.tmin, rain: b.rain, gdd: b.gdd, rainCum: b.rainCum }
}

export type PeriodSummary = {
  rainTotal: number | null
  rainDays: number
  rainMax: { value: number; date: string } | null
  tavg: number | null
  tmax: { value: number; date: string } | null
  tmin: { value: number; date: string } | null
  /** 평균 기온 − 평년 평균((평년 최고+최저)/2), 평년이 있는 날만 */
  normalDiff: number | null
  /** 기간 전체 적산온도와 평균 기온 결측 날 수 */
  gdd: number | null
  gddMissing: number
  observed: number
  total: number
}

export function summarize(days: PeriodDay[], normals?: PeriodNormals | null, base: GddBase = 10): PeriodSummary {
  const rainRows = days.filter((d) => d.rain != null)
  const pick = (key: 'tmax' | 'tmin' | 'rain', better: (a: number, b: number) => boolean) => {
    let best: { value: number; date: string } | null = null
    for (const d of days) {
      const v = d[key]
      if (v == null) continue
      if (!best || better(v, best.value)) best = { value: v, date: d.date }
    }
    return best
  }
  // 평년 평균 기온(일평균 기온의 평년)과 비교한다 — (평년 최고+최저)/2는 0.3~0.5℃ 높아 '평년보다'가 작게 나온다
  const paired = days.filter((d) => d.tavg != null && normals?.values[d.date]?.[2] != null)
  const diff = paired.length
    ? round1(paired.reduce((acc, d) => acc + (d.tavg as number) - (normals!.values[d.date][2] as number), 0) / paired.length)
    : null
  return {
    rainTotal: rainRows.length ? round1(rainRows.reduce((a, d) => a + (d.rain as number), 0)) : null,
    // 전국 평균은 날마다 비 온 지점 비율을 더한다 = 지점별 강수일수의 평균(기상청 '전국 강수일수'와 같은 정의)
    rainDays: days.some((d) => d.wet != null) ? round1(days.reduce((sum, d) => sum + (d.wet ?? 0), 0)) : rainRows.filter((d) => (d.rain as number) >= 0.1).length,
    rainMax: pick('rain', (a, b) => a > b),
    tavg: mean(nums(days.map((d) => d.tavg))),
    tmax: pick('tmax', (a, b) => a > b),
    tmin: pick('tmin', (a, b) => a < b),
    normalDiff: diff,
    gdd: cumulative(days, base).gdd.at(-1) ?? null,
    gddMissing: cumulative(days, base).gddMissing,
    observed: days.filter((d) => d.tavg != null || d.tmax != null || d.rain != null).length,
    total: days.length,
  }
}

const csvCell = (v: string | number | null | undefined) => {
  if (v == null) return ''
  const s = String(v)
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

/** 엑셀에서 바로 열리는 CSV(UTF-8 BOM). 머리에 지점·자료 출처를 적고, 빈칸 = 결측. */
export function toCsv(result: PeriodResult, buckets: PeriodBucket[], unit: PeriodUnit, base: GddBase = 10, prev?: { start: string; end: string; days: PeriodDay[] } | null): string {
  const st = result.station
  const where =
    st.source === 'national'
      ? [st.name, `기상청 '전국 평균' 산출 지점 중 ${st.station_count ?? 62}곳의 일값 산술평균(제주 4곳 제외)`]
      : [st.name, st.source === 'asos' ? `기상청 지점번호 ${st.id}` : `농업기상 지점코드 ${st.id}`]
  if (st.lat != null && st.lon != null) where.push(`위도 ${st.lat} 경도 ${st.lon}`)
  if (st.height_m != null) where.push(`해발 ${st.height_m}m`)
  const head = [
    `# 자료: ${result.source_label}`,
    `# 지점: ${where.join(' · ')}`,
    `# 기간: ${result.start} ~ ${result.end} · 단위: ${UNIT_LABEL[unit]}`,
    '# 빈칸은 결측(관측값 없음). 순·월 값은 관측된 날만으로 낸 평균·합계입니다.',
    `# 적산온도: 기간 첫날부터 Σ max(0, 일평균 기온 − ${base}℃), 평균 기온 결측일은 더하지 않음. 누적 강수량도 기간 첫날부터.`,
  ]
  if (result.normals) head.push(`# 평년: 기상청 ${result.normals.station}${result.normals.stn_id === 'national' ? '' : ' 관측소'} ${result.normals.period} 일 최고·최저${hasNormalMean(result.normals) ? '·평균(일평균 기온)' : ''} 평년값`)
  if (prev) head.push(`# 작년 같은 기간: ${prev.start} ~ ${prev.end}(같은 지점, 같은 달·날에 맞춤. 2/29는 작년 2/28)`)
  const prevCols = prev
    ? unit === 'day'
      ? ['작년 평균 기온(℃)', '작년 강수량(mm)', '작년 적산온도(℃·일)', '작년 누적 강수량(mm)']
      : ['작년 평균 기온(℃)', '작년 강수량 합(mm)', '작년 적산온도(구간 끝, ℃·일)', '작년 누적 강수량(구간 끝, mm)']
    : []
  const withMean = hasNormalMean(result.normals)
  const normalCols = result.normals ? ['평년 최고 기온(℃)', '평년 최저 기온(℃)', ...(withMean ? ['평년 기온(℃)'] : [])] : []
  const cumCols = [`적산온도(기준 ${base}℃, ℃·일)`, '누적 강수량(mm)']
  if (unit === 'day') {
    const cum = cumulative(result.days, base)
    const pc = prev ? cumulative(prev.days, base) : null
    const rows = result.days.map((d, i) => {
      const n = result.normals?.values[d.date]
      const p = prev?.days[i]
      return [d.date, d.tavg, d.tmax, d.tmin, d.rain, ...(result.normals ? [n?.[0], n?.[1], ...(withMean ? [n?.[2]] : [])] : []), cum.gdd[i], cum.rainCum[i], ...(prev ? [p?.tavg, p?.rain, pc?.gdd[i], pc?.rainCum[i]] : [])].map(csvCell).join(',')
    })
    return `\ufeff${[...head, ['날짜', '평균 기온(℃)', '최고 기온(℃)', '최저 기온(℃)', '강수량(mm)', ...normalCols, ...cumCols, ...prevCols].join(','), ...rows].join('\r\n')}\r\n`
  }
  const rows = buckets.map((b) =>
    [b.label, b.start, b.end, b.days, b.tavg, b.tmax, b.tmin, b.rain, b.rainMissing, ...(result.normals ? [b.normalMax, b.normalMin, ...(withMean ? [b.normalAvg] : [])] : []), b.gdd, b.rainCum, ...(prev ? [b.prev?.tavg, b.prev?.rain, b.prev?.gdd, b.prev?.rainCum] : [])].map(csvCell).join(','),
  )
  const cols = ['구간', '시작', '끝', '날 수', '평균 기온(℃)', '평균 최고 기온(℃)', '평균 최저 기온(℃)', '강수량 합(mm)', '강수 결측 날 수', ...normalCols, `적산온도(구간 끝, 기준 ${base}℃, ℃·일)`, '누적 강수량(구간 끝, mm)', ...prevCols]
  return `\ufeff${[...head, cols.join(','), ...rows].join('\r\n')}\r\n`
}

export function fileStem(result: PeriodResult): string {
  return `기상_${result.station.name.replace(/\s+/g, '')}_${result.start}_${result.end}`
}

/** 그래프 눈금 — 범위를 보기 좋은 간격(1·2·5×10^n)으로 나눈다. */
export function niceTicks(min: number, max: number, target = 5): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0]
  if (min === max) {
    min -= 1
    max += 1
  }
  const raw = (max - min) / target
  const mag = 10 ** Math.floor(Math.log10(raw))
  const step = [1, 2, 2.5, 5, 10].map((s) => s * mag).find((s) => s >= raw) ?? 10 * mag
  const start = Math.floor(min / step) * step
  const out: number[] = []
  for (let v = start; v <= max + step * 0.5; v += step) out.push(Math.round(v * 1000) / 1000)
  if (out[out.length - 1] < max) out.push(Math.round((out[out.length - 1] + step) * 1000) / 1000)
  return out
}

/** 빠른 기간(오늘 기준, 관측은 어제까지) */
export function quickRanges(today: Date): { id: string; label: string; start: string; end: string }[] {
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1)
  const back = (days: number) => new Date(yesterday.getFullYear(), yesterday.getMonth(), yesterday.getDate() - days + 1)
  const y = today.getFullYear()
  return [
    { id: '30d', label: '최근 30일', start: iso(back(30)), end: iso(yesterday) },
    { id: 'this-year', label: `올해(${y})`, start: `${y}-01-01`, end: iso(yesterday) },
    { id: 'last-year', label: `작년(${y - 1})`, start: `${y - 1}-01-01`, end: `${y - 1}-12-31` },
    { id: '365d', label: '최근 1년', start: iso(back(365)), end: iso(yesterday) },
  ]
}
