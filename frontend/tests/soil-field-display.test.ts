import { describe, expect, test } from 'vitest'

import {
  formatSoilExamDate,
  formatSoilMetricValue,
  formatSoilOverallScore,
  getSoilStatusLabel,
  getSoilStatusToneClass,
  makeSoilFieldCoreMetrics,
  SOIL_OPTIMAL_RANGE_SOURCE,
  soilExtraRangeText,
  soilLandUse,
  soilOptimalRange,
  soilRangeBasisLabel,
  soilRangeBasisNote,
  soilRangeStatus,
} from '../src/lib/soil-field-display.ts'
import { soilAllClearText, soilRangeText } from '../src/lib/soil-parcels.ts'
import type { SoilItem } from '../src/types/dashboard'

describe('토양 표시 포맷터', () => {
  test('검정일 YYYYMMDD → YYYY-MM-DD', () => {
    expect(formatSoilExamDate('20260415')).toBe('2026-04-15')
    expect(formatSoilExamDate('2026')).toBe('-')
    expect(formatSoilExamDate(undefined)).toBe('-')
  })

  test('수치는 소수 1자리, 비수치는 대시', () => {
    expect(formatSoilMetricValue('6.55')).toBe('6.5')
    expect(formatSoilMetricValue('-')).toBe('-')
    expect(formatSoilMetricValue(undefined)).toBe('-')
  })

  test('종합점수 포맷', () => {
    expect(formatSoilOverallScore(37.25)).toBe('37.3점')
    expect(formatSoilOverallScore(null)).toBe('-')
  })

  test('상태 라벨: 지표별 문구와 미지정 상태 방어', () => {
    expect(getSoilStatusLabel('om', 'low')).toBe('부족')
    expect(getSoilStatusLabel('acid', 'low')).toBe('낮음')
    expect(getSoilStatusLabel('k', '이상한값')).toBe('자료 없음')
    expect(getSoilStatusToneClass('high')).toContain('danger')
  })
})

describe('필지 핵심 지표 생성', () => {
  // 밭: pH 6.0~7.0 · 유기물 20~30 · EC 2.0 이하 · 유효인산 300~550 · 칼륨 0.5~0.8 (농촌진흥청 고시 별표 4)
  const item = {
    exam_type: '밭',
    acid: '6.5',
    om: '15',
    elcd: '2.4',
    vldpha: '-',
    k: '1.2',
    // 백엔드 점수 상태는 일부러 반대로 준다 — 화면 상태는 점수가 아니라 적정 범위로 정한다
    field_scores: {
      acid: { status: 'low', value: 6.5, score: 100 },
      om: { status: 'optimal', value: 15, score: 20 },
      elcd: { status: 'optimal', value: 2.4, score: 0 },
      k: { status: 'optimal', value: 1.2, score: 80 },
    },
  } as unknown as SoilItem

  test('5개 지표를 고정 순서로 만들고 상태·힌트를 적정 범위로 정한다', () => {
    const metrics = makeSoilFieldCoreMetrics(item)
    expect(metrics.map((m) => m.key)).toEqual(['acid', 'om', 'elcd', 'vldpha', 'k'])

    const acid = metrics[0]
    // pH 6.5 → (6.5-4.5)/(8.0-4.5) = 57.1%
    expect(acid.markerPercent).toBeCloseTo(57.14, 1)
    expect(acid.status).toBe('optimal')
    expect(acid.actionHint).toBeNull()
    expect(acid.score).toBe(100)

    const om = metrics[1]
    expect(om.status).toBe('low')
    expect(om.statusLabel).toBe('부족')
    expect(om.actionHint).toContain('퇴비')
    expect(om.valueLabel).toBe('15.0 g/kg')
    expect(om.score).toBe(20) // 점수는 백엔드 값 그대로

    const elcd = metrics[2]
    expect(elcd.status).toBe('high')
    expect(elcd.actionHint).toContain('염류')

    expect(metrics[4]).toMatchObject({ status: 'high', statusLabel: '높음' })
  })

  test('자료 없는 지표는 no_data로 안전 처리', () => {
    const metrics = makeSoilFieldCoreMetrics(item)
    const vldpha = metrics[3]
    expect(vldpha.status).toBe('no_data')
    expect(vldpha.value).toBe('-')
    expect(vldpha.numericValue).toBeNull()
    expect(vldpha.markerPercent).toBeNull()
    expect(vldpha.score).toBeNull()
  })
})

describe('적정 범위 — 농촌진흥청 고시 별표 4(토지이용별)', () => {
  const text = (examType: string) => Object.fromEntries(
    makeSoilFieldCoreMetrics({ exam_type: examType } as unknown as SoilItem).map((m) => [m.key, soilRangeText(m)]),
  )

  test('검정 유형 → 구분(표에 없는 임야·기타는 밭 기준)', () => {
    expect(['논', '간척지(논)', '밭', '간척지(밭)', '과수원', '시설재배지', '임야', '기타', ''].map((t) => soilLandUse(t)))
      .toEqual(['paddy', 'paddy', 'upland', 'upland', 'orchard', 'facility', 'upland', 'upland', 'upland'])
    expect(soilRangeBasisLabel('시설재배지')).toBe('시설재배지 토양')
    // 표에 없는 유형은 '참고'로 적고 한 줄을 덧붙인다
    expect(soilRangeBasisLabel(undefined)).toBe('밭 토양(참고)')
    expect(soilRangeBasisLabel('임야')).toBe('밭 토양(참고)')
    expect(soilRangeBasisLabel('간척지(논)')).toBe('논 토양(참고)')
    expect(soilRangeBasisNote('밭')).toBeNull()
    expect(soilRangeBasisNote('임야')).toBe('‘임야’ 유형은 고시에 구분이 없어 밭 토양 범위를 참고로 보여 줍니다.')
    expect(soilRangeBasisNote('')).toContain('토지이용이 적혀 있지 않은')
  })

  test('표의 값 그대로', () => {
    expect(text('논')).toEqual({ acid: '5.5~6.5', om: '20~30 g/kg', elcd: '2.0 이하 dS/m', vldpha: '80~120 mg/kg', k: '0.20~0.30 cmol+/kg' })
    expect(text('밭')).toEqual({ acid: '6.0~7.0', om: '20~30 g/kg', elcd: '2.0 이하 dS/m', vldpha: '300~550 mg/kg', k: '0.50~0.80 cmol+/kg' })
    expect(text('과수원')).toEqual(text('밭'))
    expect(text('시설재배지')).toEqual({ ...text('밭'), om: '25~35 g/kg' })
  })

  test('경계값은 적정, 벗어나면 낮음·높음 — 같은 값도 토지이용에 따라 달라진다', () => {
    const range = soilOptimalRange('k', '밭')
    expect([0.49, 0.5, 0.8, 0.81].map((v) => soilRangeStatus(v, range))).toEqual(['low', 'optimal', 'optimal', 'high'])
    expect(soilRangeStatus(null, range)).toBe('no_data')
    expect(soilRangeStatus(0, soilOptimalRange('elcd', '밭'))).toBe('optimal') // EC는 아래 끝이 없다
    expect(soilRangeStatus(-0.1, soilOptimalRange('elcd', '밭'))).toBe('optimal') // 눈금 끝보다 작아도 '낮음'이 아니다
    expect(soilOptimalRange('elcd', '밭').openLow).toBe(true)
    expect(soilOptimalRange('acid', '밭').openLow).toBe(false)
    const status = (examType: string) => makeSoilFieldCoreMetrics({ exam_type: examType, vldpha: '110', k: '0.25' } as unknown as SoilItem)
      .filter((m) => m.key === 'vldpha' || m.key === 'k').map((m) => m.status)
    expect(status('논')).toEqual(['optimal', 'optimal'])
    expect(status('밭')).toEqual(['low', 'low'])
  })

  test('점수표 문턱(유기물 55·EC 0.21·칼륨 1.01)을 적정 범위로 쓰지 않는다', () => {
    // 회곡리 576(밭) 2023 검정값 — EC 0.38은 적정, 나머지는 벗어남
    const m = Object.fromEntries(makeSoilFieldCoreMetrics({ exam_type: '밭', acid: '5.500', om: '5.400', elcd: '0.380', vldpha: '14.600', k: '0.190' } as unknown as SoilItem).map((x) => [x.key, x.status]))
    expect(m).toEqual({ acid: 'low', om: 'low', elcd: 'optimal', vldpha: 'low', k: 'low' })
    expect(SOIL_OPTIMAL_RANGE_SOURCE.title).toBe('농업자원과 농업환경의 실태조사 및 평가 기준')
  })

  test('칼슘·마그네슘·유효규산은 고시 범위를 글로만(유효규산은 논에만)', () => {
    expect(['논', '밭', '과수원', '시설재배지'].map((t) => soilExtraRangeText('ca', t))).toEqual(['5.0~6.0', '5.0~6.0', '5.0~6.0', '5.0~6.0'])
    expect(['논', '밭', '과수원', '시설재배지'].map((t) => soilExtraRangeText('mg', t))).toEqual(['1.5~2.0', '1.5~2.0', '1.5~2.0', '1.5~2.0'])
    expect(['논', '밭', '과수원', '시설재배지'].map((t) => soilExtraRangeText('vldsia', t))).toEqual(['157 이상', null, null, null])
    // 판정에는 넣지 않는다 — 핵심 항목은 여전히 다섯
    expect(makeSoilFieldCoreMetrics({ exam_type: '논', ca: '1.0', mg: '9.9' } as unknown as SoilItem).map((m) => m.key)).toEqual(['acid', 'om', 'elcd', 'vldpha', 'k'])
  })

  test("자료 없는 항목을 '모두 적정'으로 세지 않는다", () => {
    const paddy = { exam_type: '논', acid: '6.0', om: '25', vldpha: '100', k: '0.25' } as unknown as SoilItem // EC 없음
    const metrics = makeSoilFieldCoreMetrics(paddy)
    expect(metrics.filter((m) => m.status === 'low' || m.status === 'high')).toEqual([])
    expect(soilAllClearText(metrics, '논 토양')).toBe('측정된 4개 항목이 모두 논 토양 적정 범위입니다(EC 자료 없음)')
    expect(soilAllClearText(makeSoilFieldCoreMetrics({ ...paddy, elcd: '0.5' } as unknown as SoilItem), '논 토양')).toBe('핵심 5개 항목이 모두 논 토양 적정 범위입니다')
    expect(soilAllClearText(makeSoilFieldCoreMetrics({ exam_type: '논' } as unknown as SoilItem), '논 토양')).toBe('핵심 항목의 검정값이 없습니다')
  })
})

describe('유기물은 범위를 넘어도 높음으로 경고하지 않는다(2026-11-18 형님 결정)', () => {
  test("밭 45 g/kg·시설 40 g/kg → '충분'(적정 상태), 벗어난 항목에 세지 않는다", () => {
    const om = (examType: string, value: string) => makeSoilFieldCoreMetrics({ exam_type: examType, om: value } as unknown as SoilItem).find((m) => m.key === 'om')!
    expect(om('밭', '45')).toMatchObject({ status: 'optimal', statusLabel: '충분', actionHint: null })
    expect(om('시설재배지', '40')).toMatchObject({ status: 'optimal', statusLabel: '충분' })
    expect(om('밭', '25')).toMatchObject({ status: 'optimal', statusLabel: '적정' })
    expect(om('밭', '15')).toMatchObject({ status: 'low', statusLabel: '부족' })
    // 범위 글은 고시 그대로
    expect(soilRangeText(om('밭', '45'))).toBe('20~30 g/kg')
  })
})
