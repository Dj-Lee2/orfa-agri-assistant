// 농업 환경 지도 계산 — 화면(DOM·지도)과 떨어진 순수 함수만. tests/env-map.test.ts.
import type { SoilChemStats, SoilMetricKey, SoilUseKey } from '@/api/dashboard/env-map'

// ── 래스터 격자 (메르카토르 세로 간격: 지도 ImageSource가 네 귀퉁이 사이를 메르카토르로 펴서 붙인다)

export type GridSpec = { west: number; east: number; south: number; north: number; width: number; height: number }

/** 본토·제주·울릉 — 독도는 대표 격자가 없어 뺀다. */
export const KOREA_GRID: GridSpec = { west: 124.5, east: 131.0, south: 33.0, north: 38.7, width: 340, height: 0 }
KOREA_GRID.height = gridHeightFor(KOREA_GRID)

export function mercY(lat: number) {
  return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))
}

export function invMercY(y: number) {
  return (360 / Math.PI) * Math.atan(Math.exp(y)) - 90
}

export function gridHeightFor(spec: Omit<GridSpec, 'height'> & { height?: number }) {
  const lonSpan = ((spec.east - spec.west) * Math.PI) / 180
  return Math.round((spec.width * (mercY(spec.north) - mercY(spec.south))) / lonSpan)
}

/** 지도에 붙일 네 귀퉁이 [lon, lat] — 왼위·오위·오아래·왼아래 */
export function gridCorners(spec: GridSpec): [[number, number], [number, number], [number, number], [number, number]] {
  return [[spec.west, spec.north], [spec.east, spec.north], [spec.east, spec.south], [spec.west, spec.south]]
}

export function pixelLonLat(spec: GridSpec, i: number, j: number): [number, number] {
  const lon = spec.west + ((i + 0.5) / spec.width) * (spec.east - spec.west)
  const top = mercY(spec.north)
  const y = top - ((j + 0.5) / spec.height) * (top - mercY(spec.south))
  return [lon, invMercY(y)]
}

export function lonLatToPixel(spec: GridSpec, lon: number, lat: number): number {
  const i = Math.floor(((lon - spec.west) / (spec.east - spec.west)) * spec.width)
  const top = mercY(spec.north)
  const j = Math.floor(((top - mercY(lat)) / (top - mercY(spec.south))) * spec.height)
  if (i < 0 || j < 0 || i >= spec.width || j >= spec.height) return -1
  return j * spec.width + i
}

// ── 역거리 가중(IDW) — 칸마다 가까운 k개 지점과 무게를 한 번만 구해 두고, 시각마다 곱하기만 한다

export type IdwWeights = { k: number; index: Int32Array; weight: Float32Array; mask: Uint8Array }

export function buildIdwWeights(
  spec: GridSpec,
  points: { lat: number; lon: number }[],
  mask: Uint8Array,
  k = 6,
  power = 2,
): IdwWeights {
  const n = spec.width * spec.height
  const index = new Int32Array(n * k).fill(-1)
  const weight = new Float32Array(n * k)
  const px = points.map((p) => p.lon * Math.cos((p.lat * Math.PI) / 180))
  const py = points.map((p) => p.lat)
  const bestD = new Float64Array(k)
  const bestI = new Int32Array(k)
  for (let j = 0; j < spec.height; j += 1) {
    for (let i = 0; i < spec.width; i += 1) {
      const cell = j * spec.width + i
      if (!mask[cell]) continue
      const [lon, lat] = pixelLonLat(spec, i, j)
      const x = lon * Math.cos((lat * Math.PI) / 180)
      bestD.fill(Infinity)
      bestI.fill(-1)
      for (let p = 0; p < points.length; p += 1) {
        const dx = px[p] - x
        const dy = py[p] - lat
        const d = dx * dx + dy * dy
        if (d >= bestD[k - 1]) continue
        let slot = k - 1
        while (slot > 0 && bestD[slot - 1] > d) {
          bestD[slot] = bestD[slot - 1]
          bestI[slot] = bestI[slot - 1]
          slot -= 1
        }
        bestD[slot] = d
        bestI[slot] = p
      }
      for (let s = 0; s < k; s += 1) {
        if (bestI[s] < 0) continue
        index[cell * k + s] = bestI[s]
        // d는 거리 제곱 → power/2 제곱. 바로 위 지점은 무게를 크게(0 나눗셈 방지).
        weight[cell * k + s] = 1 / Math.max(bestD[s], 1e-6) ** (power / 2)
      }
    }
  }
  return { k, index, weight, mask }
}

/** 시각 a와 b 사이(0~1)를 섞은 지점 값 → 칸 값(바다 NaN). 값이 없는 지점은 빼고 다시 나눈다. */
export function interpolateFrame(w: IdwWeights, values: Float32Array, out: Float32Array) {
  const { k, index, weight, mask } = w
  for (let cell = 0; cell < mask.length; cell += 1) {
    if (!mask[cell]) {
      out[cell] = Number.NaN
      continue
    }
    let sum = 0
    let wsum = 0
    for (let s = 0; s < k; s += 1) {
      const p = index[cell * k + s]
      if (p < 0) continue
      const v = values[p]
      if (Number.isNaN(v)) continue
      sum += v * weight[cell * k + s]
      wsum += weight[cell * k + s]
    }
    out[cell] = wsum > 0 ? sum / wsum : Number.NaN
  }
  return out
}

/** 지점별 시계열에서 시각 t(소수 = 두 시각 사이) 값 */
export function pointValuesAt(series: (number | null)[][], t: number, out: Float32Array) {
  const a = Math.floor(t)
  const f = t - a
  for (let p = 0; p < series.length; p += 1) {
    const va = series[p][a]
    const vb = series[p][Math.min(a + 1, series[p].length - 1)]
    if (va == null && vb == null) out[p] = Number.NaN
    else if (va == null) out[p] = vb as number
    else if (vb == null || f === 0) out[p] = va
    else out[p] = va + (vb - va) * f
  }
  return out
}

// ── 색

export type ColorStop = [number, string]
export type ColorScale = { stops: ColorStop[]; stepped?: boolean; transparentBelow?: number }

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

export function colorAt(scale: ColorScale, v: number): [number, number, number, number] {
  const { stops } = scale
  if (Number.isNaN(v)) return [0, 0, 0, 0]
  if (scale.transparentBelow != null && v < scale.transparentBelow) return [0, 0, 0, 0]
  if (v <= stops[0][0]) return [...hexToRgb(stops[0][1]), 255]
  for (let s = 1; s < stops.length; s += 1) {
    if (v < stops[s][0]) {
      if (scale.stepped) return [...hexToRgb(stops[s - 1][1]), 255]
      const [v0, c0] = stops[s - 1]
      const [v1, c1] = stops[s]
      const f = (v - v0) / (v1 - v0)
      const a = hexToRgb(c0)
      const b = hexToRgb(c1)
      return [Math.round(a[0] + (b[0] - a[0]) * f), Math.round(a[1] + (b[1] - a[1]) * f), Math.round(a[2] + (b[2] - a[2]) * f), 255]
    }
  }
  return [...hexToRgb(stops[stops.length - 1][1]), 255]
}

export function paintFrame(values: Float32Array, scale: ColorScale, image: Uint8ClampedArray, alpha = 225) {
  for (let cell = 0; cell < values.length; cell += 1) {
    const [r, g, b, a] = colorAt(scale, values[cell])
    image[cell * 4] = r
    image[cell * 4 + 1] = g
    image[cell * 4 + 2] = b
    image[cell * 4 + 3] = a ? alpha : 0
  }
}

export const WEATHER_LAYERS = {
  tmp: {
    label: '기온', unit: '°C', digits: 0,
    // 농사철 기온(5~30°C)에서 색 차이가 크게 — 2~4°C마다 색이 바뀐다.
    scale: { stops: [[-15, '#3f0d7a'], [-10, '#4a3bb5'], [-5, '#2f6fd0'], [0, '#1f9fd6'], [4, '#2ec4c4'], [8, '#55d39a'], [12, '#a6e07a'], [16, '#e8e86a'], [20, '#fbcf4f'], [24, '#f7a23b'], [28, '#ec6c2b'], [32, '#d73027'], [36, '#9e0142']] } as ColorScale,
  },
  pcp: {
    label: '강수', unit: 'mm/h', digits: 1,
    scale: { stepped: true, transparentBelow: 0.1, stops: [[0.1, '#c6dbef'], [0.5, '#9ecae1'], [1, '#6baed6'], [3, '#3182bd'], [5, '#08519c'], [10, '#54278f'], [20, '#7a0177'], [30, '#ae017e']] } as ColorScale,
  },
  reh: {
    label: '습도', unit: '%', digits: 0,
    scale: { stops: [[20, '#a6611a'], [40, '#dfc27d'], [60, '#e6efe9'], [75, '#80cdc1'], [90, '#018571'], [100, '#01665e']] } as ColorScale,
  },
  wsd: {
    label: '바람', unit: 'm/s', digits: 1,
    scale: { stops: [[0, '#fcfbfd'], [2, '#dadaeb'], [4, '#9e9ac8'], [6, '#807dba'], [9, '#6a51a3'], [14, '#3f007d']] } as ColorScale,
  },
} as const

export type WeatherLayerKey = keyof typeof WEATHER_LAYERS

// ── 토양: 구간 면적 → 추정 평균

export const SOIL_METRIC_ORDER: SoilMetricKey[] = ['ph', 'om', 'ap', 'k', 'ca', 'mg', 'si']
export const SOIL_USE_ORDER: SoilUseKey[] = ['upland', 'paddy', 'orchard', 'greenhouse']

/** 구간 가운데 값 — 양 끝 열린 구간은 옆 구간 폭의 절반만큼 바깥. */
export function binMidpoints(edges: number[]): number[] {
  const mids = [edges[0] - (edges[1] - edges[0]) / 2]
  for (let i = 1; i < edges.length; i += 1) mids.push((edges[i - 1] + edges[i]) / 2)
  mids.push(edges[edges.length - 1] + (edges[edges.length - 1] - edges[edges.length - 2]) / 2)
  return mids
}

export function binLabels(edges: number[]): string[] {
  const fmt = (v: number) => String(v)
  return [`${fmt(edges[0])} 이하`, ...edges.slice(1).map((e, i) => `${fmt(edges[i])}~${fmt(e)}`), `${fmt(edges[edges.length - 1])} 초과`]
}

export function estimateMean(areas: number[] | undefined, edges: number[] | undefined): { mean: number; area: number } | null {
  if (!areas || !edges || areas.length !== edges.length + 1) return null
  const area = areas.reduce((a, b) => a + b, 0)
  if (area <= 0) return null
  const mids = binMidpoints(edges)
  return { mean: areas.reduce((sum, a, i) => sum + a * mids[i], 0) / area, area }
}

/** 색 범위: 구간 가운데 값 처음~끝 */
export function soilScale(metric: SoilMetricKey, edges: number[]): ColorScale {
  const mids = binMidpoints(edges)
  const lo = mids[0]
  const hi = mids[mids.length - 1]
  const at = (f: number) => lo + (hi - lo) * f
  if (metric === 'ph') {
    // 산성(주황·빨강) — 중성 근처(초록) — 알칼리(파랑)
    return { stops: [[at(0), '#b2182b'], [at(0.25), '#ef8a62'], [at(0.5), '#fddbc7'], [at(0.7), '#a6dba0'], [at(0.85), '#5aae61'], [at(1), '#1b7837']] }
  }
  return { stops: [[at(0), '#fff7ec'], [at(0.2), '#fdd49e'], [at(0.4), '#fdbb84'], [at(0.6), '#fc8d59'], [at(0.8), '#d7301f'], [at(1), '#7f0000']] }
}

export function soilRegionValues(stats: SoilChemStats, metric: SoilMetricKey, use: SoilUseKey) {
  const edges = stats.meta.metrics[metric].edges[use]
  const values: Record<string, { mean: number; area: number }> = {}
  if (!edges) return { edges: undefined, values }
  for (const [code, region] of Object.entries(stats.regions)) {
    const est = estimateMean(region[metric]?.[use], edges)
    if (est) values[code] = est
  }
  return { edges, values }
}

export function cssColor([r, g, b]: [number, number, number, number] | [number, number, number]) {
  return `rgb(${r}, ${g}, ${b})`
}

// ── 필지(토양검정) — 성분 키 ↔ 검정 응답 칸, 색은 밭(유효규산은 논) 구간 기준

export const PARCEL_FIELD: Record<SoilMetricKey, 'acid' | 'om' | 'vldpha' | 'k' | 'ca' | 'mg' | 'vldsia'> = {
  ph: 'acid', om: 'om', ap: 'vldpha', k: 'k', ca: 'ca', mg: 'mg', si: 'vldsia',
}

export function parcelScaleUse(metric: SoilMetricKey): SoilUseKey {
  return metric === 'si' ? 'paddy' : 'upland'
}

/** MapLibre 색 식 — 값이 없으면 회색 */
export function parcelColorExpression(metric: SoilMetricKey, scale: ColorScale): unknown[] {
  const field = PARCEL_FIELD[metric]
  const stops = scale.stops.flatMap(([v, c]) => [v, c])
  return ['case', ['==', ['typeof', ['get', field]], 'number'], ['interpolate', ['linear'], ['get', field], ...stops], '#d4d4d4']
}

/** 화면 가운데가 이 거리(km) 넘게 옮겨 가면 필지를 다시 부른다(조회 반경 1km). */
export function kmBetween([lon1, lat1]: [number, number], [lon2, lat2]: [number, number]) {
  const dx = (lon2 - lon1) * 111.32 * Math.cos(((lat1 + lat2) / 2) * (Math.PI / 180))
  const dy = (lat2 - lat1) * 110.57
  return Math.hypot(dx, dy)
}

// ── 시각 글

const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토']

export function timeLabel(iso: string) {
  const d = new Date(`${iso}:00+09:00`)
  const kst = new Date(d.getTime() + 9 * 3600_000)
  return `${kst.getUTCMonth() + 1}.${kst.getUTCDate()}(${WEEKDAYS[kst.getUTCDay()]}) ${kst.getUTCHours()}시`
}

export type TimeTick = { i: number; label: string; align: 'start' | 'center' | 'end' }

/**
 * 시간 막대 아래 날짜 눈금 — 첫 칸과 날짜가 바뀌는 칸(00시)에 'M.D(요일)'.
 * 눈금 글자 폭(labelWidth px)을 실제 놓일 자리(가운데·왼쪽 붙임·오른쪽 붙임)로 계산해
 * 앞 글자와 gap보다 가까우면 건너뛴다. 양 끝 눈금은 막대 밖으로 나가지 않게 안쪽으로 붙인다.
 */
export function layoutTimeTicks(times: string[], width: number, labelWidth = 66, gap = 12): TimeTick[] {
  if (!times.length || width <= 0) return []
  const max = Math.max(times.length - 1, 1)
  const half = labelWidth / 2
  const raw = times.flatMap((time, i) => (i === 0 || time.endsWith('T00:00') ? [{ i, label: timeLabel(time).split(' ')[0] }] : []))
  const placed = raw.map((t) => {
    const x = (t.i / max) * width
    const align: TimeTick['align'] = x < half ? 'start' : x > width - half ? 'end' : 'center'
    const left = align === 'start' ? x : align === 'end' ? x - labelWidth : x - half
    return { ...t, align, left, right: left + labelWidth }
  })
  const out: typeof placed = []
  for (const t of placed) {
    const prev = out.at(-1)
    if (prev && t.left < prev.right + gap) {
      // 첫 칸(i=0)이 바로 다음 날 눈금과 붙으면 날짜가 바뀌는 눈금을 남긴다
      if (prev.i === 0 && out.length === 1) out.pop()
      else continue
    }
    out.push(t)
  }
  return out.map(({ i, label, align }) => ({ i, label, align }))
}

/** 지금(한국 시각)에 가장 가까운 지나지 않은 칸 */
export function nowIndex(times: string[], now = Date.now()) {
  const idx = times.findIndex((t) => new Date(`${t}:00+09:00`).getTime() + 3600_000 > now)
  return idx < 0 ? times.length - 1 : idx
}
