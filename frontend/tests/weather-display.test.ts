import { describe, expect, test } from 'vitest'

import { advisoryTone, agriFacts, daySky, fmtTemp, normalsVerdict, outlookSky, skyName, snowText } from '../src/lib/weather-display.ts'

const FULL_DAY = ['0000', '0300', '0600', '0900', '1200', '1500', '1800', '2100']
const day = (over: Record<string, unknown> = {}, times = FULL_DAY) => ({
  date: '20261003', tmx: '25.0', tmn: '10.0', pop_max: 30, sky_noon: null, pty_noon: null,
  slots: times.map((time) => ({ time })),
  ...over,
})

describe('하늘 이름', () => {
  test('값이 없으면 뜻 없는 "기상" 대신 빈 문자열', () => {
    expect(skyName(null, null)).toBe('')
    expect(skyName('구름많음', '없음')).toBe('구름 많음')
    expect(skyName('맑음', '비/눈')).toBe('눈')
  })

  test('정오 값이 없는 오늘은 정오에 가장 가까운 남은 칸, 없으면 시간대 예보', () => {
    const afternoon = day({ slots: [{ time: '1800', sky: '흐림', pty: '없음' }, { time: '2100', sky: '맑음', pty: '없음' }] })
    expect(daySky(afternoon as never)).toBe('흐림')
    const empty = day({ slots: [] })
    expect(daySky(empty as never, [{ date: '20261003', time: '1800', sky: '맑음', pty: '없음' }])).toBe('맑음')
    expect(daySky(empty as never, [])).toBe('')
  })
})

test('기온은 정수로 통일한다', () => {
  expect(fmtTemp('25.0')).toBe('25')
  expect(fmtTemp('19')).toBe('19')
  expect(fmtTemp(9.6)).toBe('10')
  expect(fmtTemp(null)).toBe('–')
})

describe('평년 비교', () => {
  const normal = { date: '20261003', tmax: 24.6, tmin: 14.1 }

  test('최고·최저를 각각 견준다 — 평균으로는 낮아도 낮 최고가 평년 범위 안이면 밤만 말한다', () => {
    const v = normalsVerdict(day() as never, normal)!
    expect(v.text).toBe('밤 4° 낮음')
    expect(v.range).toBe('14~25°')
  })

  test('2도 미만 차이는 평년 수준', () => {
    expect(normalsVerdict(day({ tmx: '26', tmn: '14' }) as never, normal)!.text).toBe('평년 수준')
  })

  test('06시·15시가 지나 남은 시각으로만 채운 오늘 값은 비교하지 않는다', () => {
    expect(normalsVerdict(day({}, ['1800', '2100']) as never, normal)).toBeNull()
    expect(normalsVerdict(day({}, ['1500', '1800', '2100']) as never, normal)!.text).toBe('평년 수준')
  })

  test('평년 자료가 없으면 null', () => {
    expect(normalsVerdict(day() as never, null)).toBeNull()
  })
})

describe('작업 판단 상태', () => {
  test('"조건 확인(watch)"은 노랑이 아니라 회색 확인, 위험만 빨강', () => {
    expect(advisoryTone('watch')).toBe('info')
    expect(advisoryTone('risk')).toBe('danger')
    expect(advisoryTone('good')).toBe('neutral')
  })
})

describe('중기예보·눈·농업기상', () => {
  test('중기예보 하늘은 오전·오후가 다를 때만 화살표', () => {
    const base = { date: '20261007', pop_am: 10, pop_pm: 10, pop_max: 10, tmin: 10, tmax: 23 }
    expect(outlookSky({ ...base, sky_am: '구름많음', sky_pm: '맑음' })).toBe('구름 많음 → 맑음')
    expect(outlookSky({ ...base, sky_am: '맑음', sky_pm: '맑음' })).toBe('맑음')
    expect(outlookSky({ ...base, sky_am: null, sky_pm: null })).toBe('')
  })

  test('눈은 쌓이는 날만 — 연장일은 정도로', () => {
    expect(snowText(day({ sno_total_cm: 0 }) as never)).toBe('')
    expect(snowText(day({ sno_total_cm: 0.5 }) as never)).toBe('눈 1cm 미만')
    expect(snowText(day({ sno_total_cm: 3 }) as never)).toBe('눈 3cm')
    expect(snowText(day({ extended: true, snow_level: '많은 눈' }) as never)).toBe('많은 눈')
  })

  test('농업기상 요약은 값이 있는 칸만, 토양수분 변화는 %p로', () => {
    const facts = agriFacts({
      station: '나주시 봉황면', period: ['20260925', '20261001'], days: [],
      summary: { rain_total: 49.6, rain_days: 2, soil_moisture: 9.5, soil_moisture_change: 7.2, soil_temp: null, solar_avg: 12.4 },
    })
    expect(facts.map((f) => f.label)).toEqual(['지난 7일 비', '토양수분', '하루 일사량'])
    expect(facts[1].hint).toBe('7일 전보다 7.2%p 높음')
    expect(facts[0].hint).toBe('2일 내림')
  })
})
