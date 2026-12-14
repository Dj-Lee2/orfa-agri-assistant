import { describe, expect, it } from 'vitest'
import {
  KOREA_GRID,
  WEATHER_LAYERS,
  binLabels,
  binMidpoints,
  buildIdwWeights,
  colorAt,
  estimateMean,
  gridCorners,
  interpolateFrame,
  lonLatToPixel,
  nowIndex,
  pixelLonLat,
  pointValuesAt,
  timeLabel,
} from '../src/lib/env-map'

describe('농업 환경 지도 격자', () => {
  it('메르카토르 격자의 픽셀 ↔ 위경도가 서로 돌아온다', () => {
    expect(KOREA_GRID.height).toBeGreaterThan(300)
    const [lon, lat] = pixelLonLat(KOREA_GRID, 120, 200)
    expect(lonLatToPixel(KOREA_GRID, lon, lat)).toBe(200 * KOREA_GRID.width + 120)
    expect(lonLatToPixel(KOREA_GRID, 120, 37)).toBe(-1)
    expect(gridCorners(KOREA_GRID)[0]).toEqual([KOREA_GRID.west, KOREA_GRID.north])
  })

  it('거리 가중 보간은 지점 위에서 그 지점 값, 사이에서는 가운데 값, 바다는 비운다', () => {
    const spec = { west: 126, east: 128, south: 36, north: 37, width: 20, height: 12 }
    const mask = new Uint8Array(spec.width * spec.height).fill(1)
    mask[0] = 0
    const points = [{ lon: 126.05, lat: 36.5 }, { lon: 127.95, lat: 36.5 }]
    const weights = buildIdwWeights(spec, points, mask, 2)
    const out = new Float32Array(mask.length)
    interpolateFrame(weights, new Float32Array([10, 20]), out)
    expect(Number.isNaN(out[0])).toBe(true)
    const left = lonLatToPixel(spec, 126.05, 36.5)
    const right = lonLatToPixel(spec, 127.95, 36.5)
    const mid = lonLatToPixel(spec, 127.0, 36.5)
    expect(out[left]).toBeLessThan(10.5)
    expect(out[right]).toBeGreaterThan(19.5)
    expect(out[mid]).toBeGreaterThan(13)
    expect(out[mid]).toBeLessThan(17)
    // 한 지점 값이 비면 남은 지점만으로
    interpolateFrame(weights, new Float32Array([Number.NaN, 20]), out)
    expect(out[left]).toBeCloseTo(20)
  })

  it('두 시각 사이 값을 섞고, 한쪽이 비면 있는 쪽을 쓴다', () => {
    const out = new Float32Array(3)
    pointValuesAt([[10, 20], [null, 4], [null, null]], 0.25, out)
    expect(out[0]).toBeCloseTo(12.5)
    expect(out[1]).toBe(4)
    expect(Number.isNaN(out[2])).toBe(true)
  })
})

describe('색', () => {
  it('강수 0.1mm 미만은 투명, 단계 색은 구간 그대로', () => {
    const scale = WEATHER_LAYERS.pcp.scale
    expect(colorAt(scale, 0)[3]).toBe(0)
    expect(colorAt(scale, 0.3)).toEqual(colorAt(scale, 0.1))
    expect(colorAt(scale, 50)[3]).toBe(255)
  })

  it('기온 색은 구간 사이를 섞는다', () => {
    const scale = WEATHER_LAYERS.tmp.scale
    const [r0] = colorAt(scale, 20)
    const [r1] = colorAt(scale, 25)
    const [rm] = colorAt(scale, 22.5)
    expect(rm).toBeGreaterThanOrEqual(Math.min(r0, r1))
    expect(rm).toBeLessThanOrEqual(Math.max(r0, r1))
  })
})

describe('토양 구간 면적', () => {
  const edges = [4.5, 5.0, 5.5, 6.0, 6.5]
  it('구간 가운데 값과 이름', () => {
    expect(binMidpoints(edges)).toEqual([4.25, 4.75, 5.25, 5.75, 6.25, 6.75])
    expect(binLabels(edges)).toEqual(['4.5 이하', '4.5~5', '5~5.5', '5.5~6', '6~6.5', '6.5 초과'])
  })
  it('면적으로 평균, 면적이 없으면 null', () => {
    const est = estimateMean([0, 0, 1, 1, 0, 0], edges)
    expect(est?.mean).toBeCloseTo(5.5)
    expect(est?.area).toBe(2)
    expect(estimateMean([0, 0, 0, 0, 0, 0], edges)).toBeNull()
    expect(estimateMean([1, 2], edges)).toBeNull()
  })
})

describe('시각', () => {
  it('한국 시각 이름과 지금 칸', () => {
    expect(timeLabel('2026-10-03T06:00')).toBe('10.3(토) 6시')
    const times = ['2026-10-02T21:00', '2026-10-02T22:00', '2026-10-02T23:00']
    expect(nowIndex(times, Date.parse('2026-10-02T21:30:00+09:00'))).toBe(0)
    expect(nowIndex(times, Date.parse('2026-10-02T22:00:00+09:00'))).toBe(1)
    expect(nowIndex(times, Date.parse('2026-10-03T05:00:00+09:00'))).toBe(2)
  })
})
