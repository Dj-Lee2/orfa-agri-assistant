import { describe, expect, test } from 'vitest'

import { aggregate, alignPrevYear, cleanBase, cumulative, daysBetween, prevYearDate, defaultUnit, niceTicks, quickRanges, summarize, toCsv, type PeriodDay, type PeriodResult } from '../src/lib/weather-period.ts'
import { anomalyGeometry, anomalyOf, chartGeometry, cumGeometry, legendItems } from '../src/lib/weather-period-chart.ts'

const day = (date: string, tavg: number | null, tmax: number | null, tmin: number | null, rain: number | null): PeriodDay => ({ date, tavg, tmax, tmin, rain })

const days: PeriodDay[] = [
  day('2025-03-01', 5, 11, -1, 0),
  day('2025-03-09', 7, 13, 1, 12.5),
  day('2025-03-11', null, null, null, null), // 결측
  day('2025-03-21', 9, 16, 2, 3),
  day('2025-04-02', 12, 19, 5, 0),
]
const normals = { station: '전주', stn_id: '146', period: '1991-2020', values: { '2025-03-01': [10, 0, 4.6] as [number, number, number], '2025-03-09': [12, 1, 6.2] as [number, number, number] } }

describe('기간 묶기', () => {
  test('순은 1–10·11–20·21–말일, 결측은 0으로 채우지 않는다', () => {
    const b = aggregate(days, 'dekad', normals)
    expect(b.map((x) => x.label)).toEqual(['3월 상순', '3월 중순', '3월 하순', '4월 상순'])
    expect(b[0]).toMatchObject({ days: 2, tavg: 6, tmax: 12, tmin: 0, rain: 12.5, rainMissing: 0, normalMax: 11, normalMin: 0.5, normalAvg: 5.4 })
    expect(b[1]).toMatchObject({ days: 1, tavg: null, rain: null, rainMissing: 1 })
  })
  test('월은 합·평균, 일은 하루 한 칸', () => {
    const m = aggregate(days, 'month')
    expect(m.map((x) => [x.label, x.rain, x.tavg])).toEqual([['2025.03', 15.5, 7], ['2025.04', 0, 12]])
    expect(m[0].rainMissing).toBe(1)
    expect(aggregate(days, 'day')).toHaveLength(5)
  })
  test('1년 넘으면 기본은 순', () => {
    expect(defaultUnit(365)).toBe('day')
    expect(defaultUnit(367)).toBe('dekad')
    expect(daysBetween('2024-01-01', '2024-12-31')).toBe(366)
  })
})

describe('요약', () => {
  test('합계·비 온 날·극값 날짜·평년 차이', () => {
    const s = summarize(days, normals)
    expect(s).toMatchObject({ rainTotal: 15.5, rainDays: 2, tavg: 8.3, observed: 4, total: 5 })
    expect(s.tmax).toEqual({ value: 19, date: '2025-04-02' })
    expect(s.tmin).toEqual({ value: -1, date: '2025-03-01' })
    expect(s.rainMax).toEqual({ value: 12.5, date: '2025-03-09' })
    // 평년 평균(일평균 기온의 평년)과 비교: (5-4.6)+(7-6.2) / 2 = 0.6 — (최고+최저)/2로 비교하면 0.3으로 작게 나왔다
    expect(s.normalDiff).toBe(0.6)
    // 평년 평균이 없는 옛 응답은 '평년보다'를 내지 않는다
    const old = { ...normals, values: { '2025-03-01': [10, 0] as [number, number] } }
    expect(summarize(days, old).normalDiff).toBeNull()
  })
})

describe('CSV', () => {
  const result: PeriodResult = {
    status: 'ok', source_label: '기상청 종관기상관측(ASOS) 일자료', station: { source: 'asos', id: '146', name: '전주', lat: 35.84, lon: 127.12, height_m: 61.4 },
    start: '2025-03-01', end: '2025-04-02', days, missing: { tavg: 1, tmax: 1, tmin: 1, rain: 1 }, normals,
  }
  test('BOM·지점 머리·빈칸 결측', () => {
    const csv = toCsv(result, aggregate(days, 'day', normals), 'day')
    expect(csv.startsWith('\ufeff# 자료: 기상청')).toBe(true)
    expect(csv).toContain('# 지점: 전주 · 기상청 지점번호 146 · 위도 35.84 경도 127.12 · 해발 61.4m')
    expect(csv).toContain('날짜,평균 기온(℃),최고 기온(℃),최저 기온(℃),강수량(mm),평년 최고 기온(℃),평년 최저 기온(℃),평년 기온(℃)')
    expect(csv).toContain('2025-03-01,5,11,-1,0,10,0,4.6')
    expect(csv).toContain('2025-03-11,,,,,,')
  })
  test('순 단위는 구간 줄', () => {
    const csv = toCsv(result, aggregate(days, 'dekad', normals), 'dekad')
    expect(csv).toContain('구간,시작,끝,날 수,평균 기온(℃)')
    expect(csv).toContain('3월 상순,2025-03-01,2025-03-09,2,6,12,0,12.5,0,11,0.5,5.4')
  })
})

describe('그래프 자리', () => {
  test('눈금은 범위를 덮는 보기 좋은 간격', () => {
    expect(niceTicks(-3.2, 34.8, 5)).toEqual([-10, 0, 10, 20, 30, 40])
    expect(niceTicks(0, 87, 4)).toEqual([0, 25, 50, 75, 100])
  })
  test('결측에서 선을 끊고, 비가 없는 날은 막대를 그리지 않는다', () => {
    const b = aggregate(days, 'day')
    const g = chartGeometry(b, 'day', { rain: true, tmax: true, tavg: true, tmin: true, normal: false, normalAvg: false, gdd: false, rainCum: false, prev: false }, 600, 300, { top: 10, right: 40, bottom: 20, left: 40 })
    expect(g.paths.tavg?.match(/M/g)).toHaveLength(2)
    expect(g.bars.map((x) => x.i)).toEqual([1, 3])
    expect(g.yRain(0)).toBe(280)
    // 강수 눈금 수 = 기온 눈금 수, 같은 높이
    expect(g.rainTicks).toHaveLength(g.tempTicks.length)
    g.rainTicks.forEach((r, i) => expect(g.yRain(r)).toBeCloseTo(g.yTemp(g.tempTicks[i]), 6))
  })
  test('빠른 기간은 어제까지', () => {
    const r = quickRanges(new Date(2026, 9, 11))
    expect(r.find((x) => x.id === '30d')).toMatchObject({ start: '2026-09-11', end: '2026-10-10' })
    expect(r.find((x) => x.id === 'last-year')).toMatchObject({ start: '2025-01-01', end: '2025-12-31' })
  })
})

describe('적산온도·누적 강수량', () => {
  test('Σ max(0, 평균 − 기준), 결측일은 더하지 않고 센다', () => {
    const c = cumulative(days, 5)
    // 5→0, 7→2, 결측, 9→4, 12→7
    expect(c.gdd).toEqual([0, 2, 2, 6, 13])
    expect(c.gddMissing).toBe(1)
    expect(c.rainCum).toEqual([0, 12.5, 12.5, 15.5, 15.5])
    expect(cumulative(days, 0).gdd.at(-1)).toBe(33)
    expect(cumulative(days, 10).gdd.at(-1)).toBe(2)
  })
  test('순·월 값은 구간 끝 누적, 요약·CSV에도 기준온도가 들어간다', () => {
    const m = aggregate(days, 'month', null, 5)
    expect(m.map((b) => [b.gdd, b.rainCum])).toEqual([[6, 15.5], [13, 15.5]])
    expect(summarize(days, null, 5)).toMatchObject({ gdd: 13, gddMissing: 1 })
    const result: PeriodResult = {
      status: 'ok', source_label: 'x', station: { source: 'agri', id: 'A1', name: '시험' }, start: '2025-03-01', end: '2025-04-02', days,
      missing: { tavg: 1, tmax: 1, tmin: 1, rain: 1 }, normals: null,
    }
    const csv = toCsv(result, aggregate(days, 'day', null, 5), 'day', 5)
    expect(csv).toContain('강수량(mm),적산온도(기준 5℃, ℃·일),누적 강수량(mm)')
    expect(csv).toContain('2025-03-09,7,13,1,12.5,2,12.5')
    expect(csv).toContain('2025-03-11,,,,,2,12.5')
    expect(toCsv(result, m, 'month', 5)).toContain('적산온도(구간 끝, 기준 5℃, ℃·일),누적 강수량(구간 끝, mm)')
  })
  test('둘 다 켜면 누적 강수는 오른쪽 눈금, 격자 높이를 맞춘다', () => {
    const b = aggregate(days, 'day', null, 0)
    const on = { rain: true, tmax: true, tavg: true, tmin: true, normal: false, normalAvg: false, gdd: true, rainCum: true, prev: false }
    const c = cumGeometry(b, 'day', on, 600, 200, { top: 10, right: 40, bottom: 20, left: 40 })
    expect(c.left).toBe('gdd')
    expect(c.right).toBe('rainCum')
    expect(c.rightTicks).toHaveLength(c.leftTicks.length)
    expect(c.paths.gdd).toMatch(/^M/)
    const only = cumGeometry(b, 'day', { ...on, gdd: false }, 600, 200, { top: 10, right: 40, bottom: 20, left: 40 })
    expect(only.left).toBe('rainCum')
    expect(only.right).toBeNull()
  })
})

describe('작년 같은 기간·기준온도 직접 입력', () => {
  const prevDays: PeriodDay[] = [
    day('2024-03-01', 3, 9, -2, 1),
    day('2024-03-09', 6, 12, 0, 0),
    day('2024-03-11', 8, 14, 2, 4),
    day('2024-03-21', 10, 17, 4, 20),
    day('2024-04-02', 11, 18, 5, 0),
  ]
  test('2/29는 작년 2/28, 작년 자료를 올해 날짜에 맞춘다', () => {
    expect(prevYearDate('2024-02-29')).toBe('2023-02-28')
    expect(prevYearDate('2026-10-10')).toBe('2025-10-10')
    const a = alignPrevYear(days, prevDays)
    expect(a.map((d) => d.date)).toEqual(days.map((d) => d.date))
    expect(a[2]).toEqual({ date: '2025-03-11', tavg: 8, tmax: 14, tmin: 2, rain: 4 })
    expect(alignPrevYear([day('2025-05-01', 1, 1, 1, 1)], prevDays)[0].tavg).toBeNull()
  })
  test('구간마다 작년 값(평균·합·구간 끝 누적)을 붙이고, CSV에 작년 열이 생긴다', () => {
    const a = alignPrevYear(days, prevDays)
    const m = aggregate(days, 'month', null, 5, a)
    expect(m[0].prev).toEqual({ tavg: 6.8, tmax: 13, tmin: 1, rain: 25, gdd: 9, rainCum: 25 })
    expect(aggregate(days, 'month', null, 5)[0].prev).toBeNull()
    const result: PeriodResult = {
      status: 'ok', source_label: 'x', station: { source: 'agri', id: 'A1', name: '시험' }, start: '2025-03-01', end: '2025-04-02', days,
      missing: { tavg: 1, tmax: 1, tmin: 1, rain: 1 }, normals: null,
    }
    const csv = toCsv(result, aggregate(days, 'day', null, 5, a), 'day', 5, { start: '2024-03-01', end: '2024-04-02', days: a })
    expect(csv).toContain('# 작년 같은 기간: 2024-03-01 ~ 2024-04-02')
    expect(csv).toContain('누적 강수량(mm),작년 평균 기온(℃),작년 강수량(mm),작년 적산온도(℃·일),작년 누적 강수량(mm)')
    expect(csv).toContain('2025-03-11,,,,,2,12.5,8,4,4,5')
  })
  test('기준온도 직접 입력은 0.5℃ 단위·0~25℃', () => {
    expect(cleanBase('8')).toBe(8)
    expect(cleanBase('7.3')).toBe(7.5)
    expect(cleanBase('6,5')).toBe(6.5)
    expect(cleanBase('40')).toBe(25)
    expect(cleanBase('-3')).toBe(0)
    expect(cleanBase('')).toBeNull()
    expect(cleanBase('abc')).toBeNull()
    expect(cumulative(days, 8).gdd.at(-1)).toBe(5)
  })
})

describe('범례·전국 평균', () => {
  const off = { rain: false, tmax: false, tavg: false, tmin: false, normal: false, normalAvg: false, gdd: false, rainCum: false, prev: false }
  test('범례는 그린 모양마다: 최고·최저는 띠 하나(하나만 켜면 선), 평년 최고·최저도 띠, 작년은 켠 칸마다', () => {
    expect(legendItems(off, { base: 10 })).toEqual([])
    expect(legendItems({ ...off, normalAvg: true }, { base: 10 }).map((x) => [x.id, x.label, x.color, x.mark])).toEqual([['normalAvg', '평년 기온', 'normalAvg', 'dash']])
    expect(legendItems({ ...off, normal: true }, { base: 10 }).map((x) => [x.id, x.label, x.color, x.mark])).toEqual([['normalBand', '평년 최고~최저 범위', 'normal', 'area']])
    expect(legendItems({ ...off, tmax: true }, { base: 10 }).map((x) => [x.id, x.mark])).toEqual([['tmax', 'line']])
    const all = legendItems({ rain: true, tmax: true, tavg: true, tmin: true, normal: true, normalAvg: true, gdd: true, rainCum: true, prev: true }, { base: 8, prevYear: '2025', normalPeriod: '1991-2020' })
    expect(all.filter((x) => x.panel === 'main').map((x) => x.label)).toEqual(['강수량', '최고~최저 범위', '평균 기온', '평년 최고~최저 범위(1991-2020)', '평년 기온(1991-2020)', '작년(2025) 평균 기온'])
    expect(all.filter((x) => x.panel === 'cum').map((x) => x.label)).toEqual(['적산온도(기준 8℃)', '작년(2025) 적산온도', '누적 강수량', '작년(2025) 누적 강수량'])
    // 평년 편차 보기: 높음·낮음 막대 + 강수, 기온 선·띠는 없음
    const anomaly = legendItems({ rain: true, tmax: true, tavg: true, tmin: true, normal: true, normalAvg: false, gdd: false, rainCum: false, prev: false }, { base: 10, view: 'anomaly', normalPeriod: '1996-2025' })
    expect(anomaly.map((x) => x.label)).toEqual(['평년 기온(1996-2025)보다 높음', '평년 기온(1996-2025)보다 낮음', '강수량'])
  })
  test('최고·최저를 둘 다 켜면 띠, 평년 최고·최저도 띠(결측에서 끊김)', () => {
    const b = aggregate(days, 'day', normals)
    const g = chartGeometry(b, 'day', { ...off, tmax: true, tmin: true, normal: true }, 600, 300, { top: 10, right: 40, bottom: 20, left: 40 })
    // 3/11은 결측이라 띠가 두 조각
    expect(g.areas.temp?.match(/M/g)).toHaveLength(2)
    expect(g.areas.temp?.match(/Z/g)).toHaveLength(2)
    expect(g.areas.normal).toMatch(/^M.*Z$/)
    expect(chartGeometry(b, 'day', { ...off, tmax: true }, 600, 300, { top: 10, right: 40, bottom: 20, left: 40 }).areas.temp).toBeUndefined()
  })
  test('평년 편차 = 평균 기온 − 평년 평균, 높으면 위·낮으면 아래 막대', () => {
    const b = aggregate(days, 'day', normals)
    expect(b.map(anomalyOf)).toEqual([0.4, 0.8, null, null, null])
    const a = anomalyGeometry(b, 'day', { ...off, rain: true }, 600, 400, { top: 10, right: 40, bottom: 20, left: 40 })
    expect(a.has).toBe(true)
    expect(a.bars.map((x) => [x.i, x.warm])).toEqual([[0, true], [1, true]])
    expect(a.bars.every((x) => x.y + x.h <= a.yA(0) + 0.01)).toBe(true)
    expect(a.split).toBeLessThan(a.rainTop)
    expect(a.rainBars.map((x) => x.i)).toEqual([1, 3])
  })
  test('평년 평균을 켜면 그 선만 더 그린다(최고·최저와 따로)', () => {
    const b = aggregate(days, 'day', normals)
    const g = chartGeometry(b, 'day', { ...off, tavg: true, normalAvg: true }, 600, 300, { top: 10, right: 40, bottom: 20, left: 40 })
    expect(g.paths.normalAvg).toMatch(/^M/)
    expect(g.paths.normalMax).toBeUndefined()
    const both = chartGeometry(b, 'day', { ...off, normal: true, normalAvg: true }, 600, 300, { top: 10, right: 40, bottom: 20, left: 40 })
    expect([both.paths.normalMax, both.paths.normalMin, both.paths.normalAvg].every((d) => d?.startsWith('M'))).toBe(true)
  })
  test('전국 평균의 비 온 날 = 날마다 비 온 지점 비율의 합(지점별 강수일수 평균)', () => {
    const nat: PeriodDay[] = [
      { ...day('2025-03-01', 5, 11, -1, 0.3), wet: 0.25 },
      { ...day('2025-03-02', 5, 11, -1, 0), wet: 0 },
      { ...day('2025-03-03', 5, 11, -1, 12), wet: 0.9 },
    ]
    expect(summarize(nat).rainDays).toBe(1.2)
    expect(summarize(days).rainDays).toBe(2)
  })
  test('전국 평균 CSV 머리는 지점 수·평년 지점 수를 적는다', () => {
    const result: PeriodResult = {
      status: 'ok', source_label: '기상청 종관기상관측(ASOS) 일자료 · 전국 62개 지점 평균',
      station: { source: 'national', id: '62', name: '전국 평균(기상청 62개 지점)', station_count: 61 }, start: '2025-03-01', end: '2025-04-02', days,
      missing: { tavg: 1, tmax: 1, tmin: 1, rain: 1 },
      normals: { station: '전국 62개 지점 평균', stn_id: 'national', period: '1991-2020', values: {} },
    }
    const csv = toCsv(result, aggregate(days, 'day', null), 'day')
    expect(csv).toContain("# 지점: 전국 평균(기상청 62개 지점) · 기상청 '전국 평균' 산출 지점 중 61곳의 일값 산술평균(제주 4곳 제외)")
    expect(csv).toContain('# 평년: 기상청 전국 62개 지점 평균 1991-2020 일 최고·최저 평년값')
  })
})

describe('가로축 달 눈금', () => {
  const span = (from: number, to: number): PeriodDay[] => {
    const out: PeriodDay[] = []
    for (let t = from; t <= to; t += 86400000) out.push({ date: new Date(t).toISOString().slice(0, 10), tavg: 10, tmax: 15, tmin: 5, rain: 1 })
    return out
  }
  const on = { rain: true, tmax: true, tavg: true, tmin: true, normal: false, normalAvg: false, gdd: false, rainCum: false, prev: false }
  const labels = (d: PeriodDay[], unit: 'day' | 'dekad' | 'month', width: number, side: number) =>
    chartGeometry(aggregate(d, unit), unit, on, width, 400, { top: 10, right: side, bottom: 20, left: side }).xTicks.map((x) => x.label)
  test('여러 해는 분기(1·4·7·10월)로 — 2달 간격이면 10월이 빠지던 것(그림 1600폭)', () => {
    const d = span(Date.UTC(2024, 0, 1), Date.UTC(2026, 9, 13))
    expect(labels(d, 'dekad', 1600, 120)).toEqual(['24.1월', '4월', '7월', '10월', '25.1월', '4월', '7월', '10월', '26.1월', '4월', '7월', '10월'])
    expect(labels(d, 'dekad', 796, 48)).toContain('10월')
  })
  test('눈금이 해마다뿐이어도 마지막 달은 자리가 되면 적는다(휴대폰)', () => {
    const d = span(Date.UTC(2024, 0, 1), Date.UTC(2026, 9, 13))
    expect(labels(d, 'dekad', 358, 38)).toEqual(['24.1월', '25.1월', '26.1월', '10월'])
  })
  test('한 해는 달마다', () => {
    const d = span(Date.UTC(2025, 0, 1), Date.UTC(2025, 11, 31))
    expect(labels(d, 'day', 796, 48)).toHaveLength(12)
  })
})
