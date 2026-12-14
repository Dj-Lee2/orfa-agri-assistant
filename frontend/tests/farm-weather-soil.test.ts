import { beforeEach, describe, expect, test } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'

// vitest가 node 환경이라 브라우저 저장소를 흉내 낸다(farm-store·farm-profile은 window.localStorage를 쓴다)
const memory = new Map<string, string>()
const storage = {
  getItem: (k: string) => memory.get(k) ?? null,
  setItem: (k: string, v: string) => { memory.set(k, String(v)) },
  removeItem: (k: string) => { memory.delete(k) },
  clear: () => memory.clear(),
}
Object.assign(globalThis, { localStorage: storage, window: Object.assign(globalThis, { localStorage: storage }) })
import type { SoilItem, WeatherAll } from '../src/types/dashboard.ts'
import { buildTimeline, daySlots, dayTempRange, kmaTime, makeWorkCards, markRainAhead, nextHours, slotFromDay, rainHeadline, reconcileSprayCard, relativeDayName, shortDays, sprayForHour, sprayRunText, SPRAY_WINDOW_LABEL, windPeak } from '../src/lib/weather-timeline.ts'
import { makeFarmWorkCards } from '../src/lib/weather-advisory-rules.ts'
import { findLots, lotOf, nearLots, offRangeMetrics, parcelsFrom, soilRangeText, soilValueText } from '../src/lib/soil-parcels.ts'
import { makeSoilFieldCoreMetrics } from '../src/lib/soil-field-display.ts'
import { addFarm, FARMS_STORAGE_KEY, readFarmStore, removeFarm, renameFarm, toggleLot, weatherLabel, type FarmStore } from '../src/lib/farm-store.ts'

const none = { label: '강수없음', value_mm: 0, lower_bound_mm: 0, upper_bound_mm: 0, qualifier: 'none' as const, is_missing: false }
const mm = (v: number) => ({ label: `${v}mm`, value_mm: v, lower_bound_mm: v, upper_bound_mm: v, qualifier: 'exact' as const, is_missing: false })

function slot(time: string, extra: Record<string, unknown> = {}) {
  return { time, temp: '20', sky: '맑음', pty: '없음', pop: '10', pcp_measurement: none, reh: '60', wsd: '2.0', vec: '90', vec_label: '동', ...extra }
}

// 2026-10-03 11시 실황 기준 — 오늘 11~23시, 내일 0~23시, 모레 연장일(3시간), 글피 00시 한 칸
const data = {
  status: 'ok',
  label: '나주시 봉황면',
  now: { status: 'ok', base_date: '20261003', base_time: '1100', data: { T1H: '22', WSD: '3.7' } },
  hourly: {
    status: 'ok', base_date: '20261003', base_time: '1130',
    items: [
      { date: '20261003', time: '1200', temp: '23', sky: '맑음', pty: '없음', wind: '4.1', vec: '58', vec_label: '동북동', rain1h_measurement: none, humidity: '45' },
      { date: '20261003', time: '1300', temp: '24', sky: '맑음', pty: '없음', wind: '2.0', vec: '70', rain1h_measurement: { ...none, is_missing: true, label: '' }, humidity: '45' },
    ],
  },
  daily: {
    status: 'ok', base_date: '20261003', base_time: '1100',
    days: [
      { date: '20261003', tmn: null, tmx: '24', pop_max: 30, sky_noon: '맑음', pty_noon: '없음', slots: ['1100', '1200', '1300', '1400', '1500'].map((t) => slot(t, t === '1300' ? { pcp_measurement: mm(1) } : {})) },
      { date: '20261004', tmn: '15', tmx: '25', pop_max: 70, sky_noon: '흐림', pty_noon: '없음', slots: Array.from({ length: 24 }, (_, h) => slot(`${String(h).padStart(2, '0')}00`, h === 6 ? { pop: '70', pcp_measurement: mm(3) } : h === 9 ? { wsd: '1.0' } : {})) },
      { date: '20261005', tmn: '11', tmx: '21', pop_max: 10, sky_noon: '맑음', pty_noon: '없음', extended: true, wind_level: '약간 강한 바람', slots: ['0000', '0300', '0600'].map((t) => slot(t, { wsd: '2', wind_level: '약한 바람' })) },
      { date: '20261006', tmn: '13', tmx: '13', pop_max: 0, sky_noon: null, pty_noon: null, slots: [slot('0000')] },
    ],
  },
} as unknown as WeatherAll

describe('기상 시간표', () => {
  const timeline = buildTimeline(data)

  test('방제 표시는 기존 방제 적합도 기준값 그대로', () => {
    expect(sprayForHour(0, 10, 2, 20, 60).state).toBe('ok')
    expect(sprayForHour(1, 10, 2, 20, 60).state).toBe('bad') // 비 0.5mm 초과
    expect(sprayForHour(0, 60, 2, 20, 60).state).toBe('bad') // 강수확률 60%
    expect(sprayForHour(0, 10, 3.1, 20, 60).state).toBe('bad') // 풍속 3m/s 초과(국내 기준 3m/s 이하만 가능)
    expect(sprayForHour(0, 10, 3.0, 20, 60).state).toBe('ok')
    expect(sprayForHour(0, 10, 1.0, 20, 60).state).toBe('check') // 1.3m/s 미만
    expect(sprayForHour(0, 10, 2, 30, 60).state).toBe('check') // 30° 이상
    expect(sprayForHour(0, 10, 2, 20, 30).state).toBe('check') // 습도 30% 이하
    expect(sprayForHour(0, 10, null, 20, 60).state).toBe('unknown')
  })

  test('초단기예보가 단기예보 칸을 덮고, 비어 있는 초단기 강수는 단기 값을 쓴다', () => {
    const at12 = timeline.find((s) => s.key === '202610031200')!
    expect(at12.wind).toBe(4.1)
    expect(at12.windDir).toBe('동북동')
    expect(at12.spray).toBe('bad')
    const at13 = timeline.find((s) => s.key === '202610031300')!
    expect(at13.rainMm).toBe(1) // 초단기 결측 → 단기 1mm
    expect(at13.windDir).toBe('동북동') // vec 70° → 16방위
  })

  test('단기예보 연장일은 강수·풍속을 숫자로 읽지 않는다', () => {
    const ext = timeline.filter((s) => s.date === '20261005')
    expect(ext.every((s) => s.wind === null && s.rainMm === null)).toBe(true)
    expect(ext[0].windText).toBe('약한 바람')
    expect(ext[0].spray).toBe('unknown')
  })

  test('앞으로 24시간은 실황 기준 시각부터', () => {
    const next = nextHours(timeline, data, 24)
    expect(next[0].key).toBe('202610031100')
    expect(next.at(-1)!.key).toBe('202610041000')
    expect(windPeak(next)!.key).toBe('202610031200')
  })

  test('방제 가능 구간 글 — 날짜를 넘으면 날짜를 붙인다', () => {
    const next = nextHours(timeline, data, 24)
    // 13시는 단기예보 1mm(초단기 강수 결측) → 피하기. 15시 다음 칸이 다음 날 0시라 이어 붙이지 않는다.
    // 뒤 6시간 안에 비 칸이 있는 '가능'은 조건 확인 — 11시(13시 비), 10/4 0~5시(6시 비)
    expect(sprayRunText(next, 'ok')).toBe('14~15시, 10/4(일) 7~8시, 10/4(일) 10시')
    expect(next.find((x) => x.hour === 13)!.spray).toBe('bad')
    expect(next.find((x) => x.hour === 11)).toMatchObject({ spray: 'check', sprayReason: '2시간 뒤 비 예보' })
    expect(next.find((x) => x.date === '20261004' && x.hour === 0)).toMatchObject({ spray: 'check', sprayReason: '6시간 뒤 비 예보' })
    expect(sprayRunText(next, 'check')).toBe('11시, 10/4(일) 0~5시, 10/4(일) 9시')
  })

  test('맨 끝 날이 00시 한 칸뿐이면 날짜 칸에서 빼고(중기예보로), 오늘 시간대는 기준 1시간 전부터', () => {
    expect(shortDays(data).map((d) => d.date)).toEqual(['20261003', '20261004', '20261005'])
    expect(daySlots(data, data.daily.days[0]).map((s) => s.hour)).toEqual([11, 12, 13, 14, 15])
    expect(daySlots(data, data.daily.days[1])).toHaveLength(24)
  })

  test('날짜 이름은 목록 순서가 아니라 기준 날짜와의 차이로', () => {
    expect(relativeDayName('20261003', data)).toBe('오늘')
    expect(relativeDayName('20261004', data)).toBe('내일')
    expect(relativeDayName('20261005', data)).toBe('모레')
    expect(relativeDayName('20261006', data)).toBe('10/6(화)')
  })

  test('24시간 비가 없으면 0mm 대신 없음', () => {
    expect(rainHeadline({ rain24Measurement: { valueMm: 0 }, precipitationTypeSignalCount: 0 } as never)).toBe('없음')
    expect(rainHeadline({ rain24Measurement: { label: '3mm', valueMm: 3, lowerBoundMm: 3, upperBoundMm: 3, qualifier: 'exact', isMissing: false }, precipitationTypeSignalCount: 0 } as never)).toBe('3mm')
  })
})

describe('토양 필지', () => {
  const region = '전남광주통합특별시 나주시 봉황면 철천리'
  const item = (lot: string, day: string, type = '논', extra: Partial<SoilItem> = {}): SoilItem => ({
    address: `${region} ${lot}`, year: day.slice(0, 4), exam_day: day, exam_type: type,
    acid: '5.900', vldpha: '84.0', vldsia: '178.4', om: '22.6', mg: '0.6', k: '0.367', ca: '5.3', elcd: '0.628', ...extra,
  })
  const parcels = parcelsFrom([
    item('1290', '20260310'), item('1290', '20251211'), item('1062-2', '20230424'),
    item('산 12', '20240101', '밭'), item('251', '20230202'), item('251-1', '20230202'), item('1290', '20240101', '밭'),
  ], region)

  test('지번만 떼고, 필지(지번+토지이용)마다 최신 검정 하나 — 지번 순(산은 뒤)', () => {
    expect(lotOf(`${region} 1062-2`, region)).toBe('1062-2')
    expect(parcels.map((p) => `${p.lot}:${p.exam_type}`)).toEqual(['251:논', '251-1:논', '1062-2:논', '1290:논', '1290:밭', '산 12:밭'])
    const p1290 = parcels.find((p) => p.lot === '1290' && p.exam_type === '논')!
    expect(p1290.exam_day).toBe('20260310')
    expect(p1290.soil_field_history_count).toBe(1)
  })

  test('지번 찾기 — 딱 맞는 필지 먼저, 없으면 가까운 본번', () => {
    const r = findLots(parcels, '1290')
    expect(r.exact.map((p) => p.exam_type)).toEqual(['논', '밭'])
    expect(findLots(parcels, '251').list.map((p) => p.lot)).toEqual(['251', '251-1'])
    expect(findLots(parcels, '').list).toHaveLength(parcels.length)
    expect(findLots(parcels, '9999').list).toEqual([])
    expect(nearLots(parcels, '1300').map((p) => p.lot)[0]).toBe('1290')
  })

  test('측정값은 제공처 값 그대로(0.367이 0.4가 되지 않게), 적정 범위는 토지이용별 고시 값에서', () => {
    expect(soilValueText('0.367')).toBe('0.367')
    expect(soilValueText('5.900')).toBe('5.9')
    expect(soilValueText('')).toBe('–')
    // parcels[0]은 논
    const m = Object.fromEntries(makeSoilFieldCoreMetrics(parcels[0]).map((x) => [x.key, x]))
    expect(soilRangeText(m.acid)).toBe('5.5~6.5')
    expect(soilRangeText(m.om)).toBe('20~30 g/kg')
    expect(soilRangeText(m.elcd)).toBe('2.0 이하 dS/m')
    expect(soilRangeText(m.vldpha)).toBe('80~120 mg/kg')
    expect(soilRangeText(m.k)).toBe('0.20~0.30 cmol+/kg')
  })

  test('벗어난 항목은 점수가 아니라 적정 범위로 센다', () => {
    // 논: pH 5.9·유기물 22.6·유효인산 84·EC 0.628은 범위 안, 칼륨 0.367만 0.2~0.3을 넘는다 — 점수 상태가 무엇이든 같다
    const scored = { ...parcels[0], field_scores: { acid: { score: 80, status: 'low' }, om: { score: 20, status: 'low' }, elcd: { score: 80, status: 'optimal' }, vldpha: { score: 40, status: 'low' }, k: { score: 100, status: 'optimal' } } }
    expect(offRangeMetrics(scored).map((x) => `${x.key}:${x.status}`)).toEqual(['k:high'])
    expect(offRangeMetrics(parcels[0]).map((x) => x.key)).toEqual(['k'])
    // 같은 값이 밭이면 pH·유효인산·칼륨이 낮다
    expect(offRangeMetrics({ ...parcels[0], exam_type: '밭' }).map((x) => `${x.key}:${x.status}`)).toEqual(['acid:low', 'vldpha:low', 'k:low'])
  })
})

describe('내 농장 저장소', () => {
  const store = (): FarmStore => ({ version: 1, farms: [], activeId: null })
  const soil = { code: '1217043022', label: '전남광주통합특별시 나주시 봉황면 철천리' }
  const weather = { sido: '전남광주통합특별시', sigungu: '나주시', dong: '봉황면', ri: '철천리', forecastArea: '' }

  beforeEach(() => { localStorage.clear() })

  test('같은 리는 한 농장 — 다시 추가하면 필지만 더하고 그 농장을 고른다', () => {
    let s = addFarm(store(), { soil })
    expect(s.farms).toHaveLength(1)
    expect(s.farms[0]).toMatchObject({ name: '철천리', label: soil.label, resolved: false })
    s = addFarm(s, { weather, lot: '1290' })
    expect(s.farms).toHaveLength(1)
    expect(s.farms[0]).toMatchObject({ lots: ['1290'], weather, soil })
    s = addFarm(s, { soil: { code: '4182031023', label: '경기도 가평군 설악면 회곡리' } })
    expect(s.farms.map((f) => f.name)).toEqual(['회곡리', '철천리'])
    expect(s.activeId).toBe(s.farms[0].id)
  })

  test('필지 담기·빼기, 이름 바꾸기, 농장 빼기', () => {
    let s = addFarm(store(), { soil, weather })
    const id = s.farms[0].id
    const farm = toggleLot(toggleLot(s.farms[0], '1290'), '1062-2')
    expect(farm.lots).toEqual(['1290', '1062-2'])
    expect(toggleLot(farm, '1290').lots).toEqual(['1062-2'])
    expect(renameFarm(farm, '  앞 논  ').name).toBe('앞 논')
    expect(renameFarm(farm, '   ').name).toBe(farm.name)
    s = removeFarm(s, id)
    expect(s).toMatchObject({ farms: [], activeId: null })
  })

  test('처음이면 예전 기상 화면 ‘내 농장으로 저장’ 지역을 첫 농장으로 옮긴다', () => {
    localStorage.setItem('orfa.farmProfile', JSON.stringify({ version: 1, region: weather, crops: [], updatedAt: '2026-10-01' }))
    const s = readFarmStore()
    expect(s.farms).toHaveLength(1)
    expect(s.farms[0]).toMatchObject({ label: weatherLabel(weather), weather, soil: null, resolved: false })
    expect(s.activeId).toBe(s.farms[0].id)
  })

  test('저장값이 있으면 그대로, 깨진 농장은 버린다', () => {
    localStorage.setItem(FARMS_STORAGE_KEY, JSON.stringify({ version: 1, activeId: 'x', farms: [
      { id: 'a', name: '앞 논', label: soil.label, soil, weather, lots: ['1290', '1290', ''] },
      { id: 'b', name: '깨짐', label: '', soil: { code: 'abc' } },
    ] }))
    localStorage.setItem('orfa.farmProfile', JSON.stringify({ version: 1, region: weather, crops: [], updatedAt: '2026-10-01' }))
    const s = readFarmStore()
    expect(s.farms.map((f) => f.id)).toEqual(['a'])
    expect(s.farms[0].lots).toEqual(['1290'])
    expect(s.activeId).toBe('a')
  })
})

// 2026-11 점검: 같은 화면 안에서 값·판단이 어긋나던 것(오늘 기온 범위, 방제 판단)
describe('기상 화면 값 맞춤', () => {
  const timeline = buildTimeline(data)

  test('하루 기온 범위 — 06시·15시 칸이 다 있으면 일 최저·최고 그대로', () => {
    expect(dayTempRange(data, data.daily.days[1])).toEqual({ min: 15, max: 25, partial: false })
  })

  test('몇 시간만 남은 오늘은 지금 기온과 남은 시간 칸으로 범위를 다시 잡는다', () => {
    // 21시: 단기예보 남은 칸은 모두 9°(tmn·tmx도 9), 초단기는 11·11·10°, 실황 12.6°(정수 13으로 맞춘다)
    const late = {
      status: 'ok',
      label: '가평군 설악면',
      now: { status: 'ok', base_date: '20261116', base_time: '2100', data: { T1H: '12.6', WSD: '1.5' } },
      hourly: { status: 'ok', base_date: '20261116', base_time: '2030', items: [
        { date: '20261116', time: '2100', temp: '11', sky: '맑음', pty: '없음', wind: '1.5', vec: '90', rain1h_measurement: none, humidity: '60' },
        { date: '20261116', time: '2200', temp: '11', sky: '맑음', pty: '없음', wind: '1.5', vec: '90', rain1h_measurement: none, humidity: '60' },
        { date: '20261116', time: '2300', temp: '10', sky: '맑음', pty: '없음', wind: '1.5', vec: '90', rain1h_measurement: none, humidity: '60' },
      ] },
      daily: { status: 'ok', base_date: '20261116', base_time: '2000', days: [
        { date: '20261116', tmn: '9', tmx: '9', pop_max: 0, sky_noon: null, pty_noon: null, slots: ['2100', '2200', '2300'].map((t) => slot(t, { temp: '9' })) },
        { date: '20261117', tmn: '4', tmx: '12', pop_max: 20, sky_noon: '맑음', pty_noon: '없음', slots: Array.from({ length: 24 }, (_, h) => slot(`${String(h).padStart(2, '0')}00`)) },
      ] },
    } as unknown as WeatherAll
    expect(dayTempRange(late, late.daily.days[0])).toEqual({ min: 9, max: 13, partial: true })
    // 날짜 탭 시간표는 단기예보 칸 그대로(그날 합계와 맞게) — 초단기로 덮은 값은 '앞으로 24시간'에서만
    expect(daySlots(late, late.daily.days[0]).map((s) => s.temp)).toEqual([9, 9, 9])
    expect(nextHours(buildTimeline(late), late, 3).map((s) => s.temp)).toEqual([11, 11, 10])
    expect(dayTempRange(late, late.daily.days[1])).toEqual({ min: 4, max: 12, partial: false })
  })

  // 시험 자료의 기준 시각(10/3 11시 실황) — 지금 시각을 고정해 넘긴다
  const at = (hhmm: string, date = '20261003') => kmaTime(date, hhmm)

  test("방제 '피하기'인데 시간표에 비 칸과 아직 남은 가능 칸이 함께 있으면 '가능 시간만'으로 적는다(경고색은 그대로)", () => {
    const raw = makeFarmWorkCards(data).find((c) => c.title === '방제 적합도')!
    expect(raw).toMatchObject({ label: '피하기', tone: 'risk', marker: '강수' })
    const next = nextHours(timeline, data, 24)
    const card = makeWorkCards(data, null, next, at('1130')).find((c) => c.title === '방제 적합도')!
    expect(card).toMatchObject({ label: SPRAY_WINDOW_LABEL, tone: 'risk', marker: '강수', detail: raw.detail, sourceIds: raw.sourceIds })
    expect(card.description).toContain('방제 가능 시간')
    expect(card.description).toContain('약제 라벨')
    // 다른 판단 카드는 그대로
    expect(makeWorkCards(data, null, next, at('1130')).filter((c) => c.title !== '방제 적합도')).toEqual(makeFarmWorkCards(data).filter((c) => c.title !== '방제 적합도'))
    // 카드 말과 시간표가 같은 결론
    expect(sprayRunText(next, 'ok')).not.toBe('')
  })

  test("가능한 시간이 없거나 이미 지난 칸뿐이면 '피하기' 그대로", () => {
    const raw = makeFarmWorkCards(data).find((c) => c.title === '방제 적합도')!
    const next = nextHours(timeline, data, 24)
    expect(reconcileSprayCard(raw, next.map((s) => ({ ...s, spray: s.spray === 'ok' ? 'bad' as const : s.spray })), at('1130'))).toBe(raw)
    expect(reconcileSprayCard(raw, [], at('1130'))).toBe(raw)
    // 11시 칸만 가능인데 지금이 12시 10분 — 그 칸은 끝났다
    const onlyRef = next.map((s) => (s.hour === 11 && s.date === '20261003' ? { ...s, spray: 'ok' as const } : { ...s, spray: 'bad' as const, sprayReason: '비 1mm' }))
    expect(reconcileSprayCard(raw, onlyRef, at('1210'))).toBe(raw)
    expect(reconcileSprayCard(raw, onlyRef, at('1140')).label).toBe(SPRAY_WINDOW_LABEL)
  })

  test("원인이 시간표에 안 보이면(실황 바람 등) '피하기' 그대로, 바람 칸이 보이면 바람 안내로", () => {
    const next = nextHours(timeline, data, 24)
    const windCard = { ...makeFarmWorkCards(data).find((c) => c.title === '방제 적합도')!, marker: '풍속' }
    // 12시 칸이 바람 4.1m/s로 '피하기' — 원인이 표에 있다
    expect(next.some((s) => s.spray === 'bad' && s.sprayReason.startsWith('바람 '))).toBe(true)
    const reconciled = reconcileSprayCard(windCard, next, at('1130'))
    expect(reconciled).toMatchObject({ label: SPRAY_WINDOW_LABEL, tone: 'risk' })
    expect(reconciled.description).toContain('바람')
    // 표에 바람 칸이 없으면(지금 실측 바람만 센 경우) 그대로
    const calm = next.filter((s) => !s.sprayReason.startsWith('바람 ') || s.spray !== 'bad')
    expect(reconcileSprayCard(windCard, calm, at('1130'))).toBe(windCard)
    // 비가 원인인 카드인데 표에는 비 칸이 없을 때도 그대로
    const rainCard = makeFarmWorkCards(data).find((c) => c.title === '방제 적합도')!
    expect(reconcileSprayCard(rainCard, next.filter((s) => !s.sprayReason.startsWith('비 ')), at('1130'))).toBe(rainCard)
  })

  test('특보로 바뀐 카드와 다른 판단은 건드리지 않는다', () => {
    const raw = makeFarmWorkCards(data).find((c) => c.title === '방제 적합도')!
    const next = nextHours(timeline, data, 24)
    const warned = { ...raw, label: '강풍주의보 발효', marker: '특보' }
    expect(reconcileSprayCard(warned, next, at('1130'))).toBe(warned)
    const irrigation = makeFarmWorkCards(data).find((c) => c.title === '관수 필요도')!
    expect(reconcileSprayCard(irrigation, next, at('1130'))).toBe(irrigation)
    const active = { wind: 'watch', typhoon: null, rain: null, snow: null, cold: null, heat: null, dry: null, titles: ['강풍주의보'] } as never
    const withWarning = makeWorkCards(data, active, next, at('1130')).find((c) => c.title === '방제 적합도')!
    expect(withWarning.label).not.toBe(SPRAY_WINDOW_LABEL)
    expect(withWarning.tone).toBe('risk')
  })

  test('오전(06시 칸은 지나고 15시 칸은 남음)에는 공식 일 최고를 그대로, 최저만 남은 칸·실황으로', () => {
    // data: 11시 기준, 오늘 칸 11~15시(모두 20°), tmx 24, tmn 없음, 실황 22°
    expect(dayTempRange(data, data.daily.days[0])).toEqual({ min: 20, max: 24, partial: true })
  })

  test('실황 기온이 없거나 결측값이면 남은 칸만으로', () => {
    const base = data.daily.days[0]
    const evening = { ...base, tmn: '9', tmx: '9', slots: base.slots.filter((slot) => slot.time === '1100').map((slot) => ({ ...slot, temp: '9' })) }
    const withNow = (t1h?: string) => ({ ...data, now: { ...data.now, data: t1h === undefined ? {} : { T1H: t1h } }, daily: { ...data.daily, days: [evening, ...data.daily.days.slice(1)] } }) as unknown as WeatherAll
    expect(dayTempRange(withNow('-998.9'), evening)).toEqual({ min: 9, max: 9, partial: true })
    expect(dayTempRange(withNow(), evening)).toEqual({ min: 9, max: 9, partial: true })
    expect(dayTempRange(withNow('13'), evening)).toEqual({ min: 9, max: 13, partial: true })
  })

  test('화면 부품은 makeFarmWorkCards를 직접 부르지 않는다(시간표와 맞춘 makeWorkCards만)', () => {
    const files = readdirSync(new URL('../src/components', import.meta.url), { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f))
    const offenders = files.filter((f) => /makeFarmWorkCards\(/.test(readFileSync(new URL(`../src/components/${f}`, import.meta.url), 'utf8')))
    expect(offenders).toEqual([])
  })

  test('비 직전 시간은 가능으로 두지 않는다 — 날짜 탭은 다음 날 새벽 비까지 본다', () => {
    const mk = (date: string, time: string, extra: Record<string, unknown> = {}) => slotFromDay({ date } as never, slot(time, extra) as never)
    const slots = [mk('20261003', '2100'), mk('20261003', '2200'), mk('20261003', '2300'), mk('20261004', '0400', { pcp_measurement: mm(2) })]
    expect(markRainAhead(slots).map((s) => s.spray)).toEqual(['ok', 'check', 'check', 'bad'])
    expect(markRainAhead(slots)[1].sprayReason).toBe('6시간 뒤 비 예보')
    // 바람 때문에 '피하기'인 칸은 비로 치지 않는다
    const windy = [mk('20261003', '2200'), mk('20261003', '2300', { wsd: '5' })]
    expect(markRainAhead(windy).map((s) => s.spray)).toEqual(['ok', 'bad'])
    // 오늘 탭: 내일 새벽 비가 오늘 밤 칸에 반영된다
    const night = { ...data, daily: { ...data.daily, days: [
      { date: '20261003', tmn: null, tmx: '24', pop_max: 10, sky_noon: '맑음', pty_noon: '없음', slots: ['2200', '2300'].map((t) => slot(t)) },
      { date: '20261004', tmn: '15', tmx: '25', pop_max: 70, sky_noon: '흐림', pty_noon: '없음', slots: [slot('0100', { pcp_measurement: mm(3) })] },
    ] }, now: { ...data.now, base_time: '2100' } } as unknown as WeatherAll
    expect(daySlots(night, night.daily.days[0]).map((s) => s.spray)).toEqual(['check', 'check'])
  })
})
