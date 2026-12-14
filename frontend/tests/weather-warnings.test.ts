import { describe, expect, test } from 'vitest'

import {
  applyWarningsToCards,
  makeFarmWorkCards,
  summarizeActiveWarnings,
} from '../src/lib/weather-advisory-rules.ts'
import type { WeatherAll, WeatherWarningItem, WeatherWarnings } from '../src/types/dashboard'

function warningItem(overrides: Partial<WeatherWarningItem>): WeatherWarningItem {
  return {
    title: '폭염경보',
    kind: '폭염',
    level: '경보',
    regions_text: '전라남도(담양, 화순)',
    matched: true,
    matched_scope: 'sigungu',
    matched_regions: ['나주동남부'],
    ...overrides,
  }
}

function warningsResponse(items: WeatherWarningItem[], status: 'ok' | 'unavailable' = 'ok'): WeatherWarnings {
  return {
    status,
    source: '기상청 기상특보 조회서비스(WthrWrnInfoService)',
    announced_at: '2026-07-23 18:30',
    warnings: items,
    region: { sido: '전라남도', sigungu: '나주시', has_match: items.some((item) => item.matched) },
  }
}

// 평온한 예보 픽스처 — 특보 오버라이드 전 기본 카드가 안정 톤이 되도록 구성
function calmFixture(): WeatherAll {
  return {
    status: 'ok',
    label: '전라남도 나주시 송월동',
    nx: 56,
    ny: 71,
    now: { status: 'ok', base_date: '20260722', base_time: '0600', data: { T1H: '22', REH: '60', WSD: '2.0' } },
    hourly: {
      status: 'ok',
      base_date: '20260722',
      base_time: '0600',
      items: [
        { date: '20260722', time: '0700', temp: '23', rain1h: '강수없음', humidity: '60', wind: '2.0', pty: '없음' },
        { date: '20260722', time: '0800', temp: '24', rain1h: '강수없음', humidity: '58', wind: '2.2', pty: '없음' },
      ],
    },
    daily: {
      status: 'ok',
      base_date: '20260722',
      base_time: '0500',
      days: [
        {
          date: '20260722',
          tmn: '20',
          tmx: '25',
          pop_max: 0,
          sky_noon: '맑음',
          pty_noon: '없음',
          reh_avg: 60,
          wsd_max: 2.5,
          pcp_total: 0,
          pcp_total_label: '강수없음',
          slots: [
            { time: '0900', temp: '24', pop: '0', pcp: 0, pcp_label: '강수없음', reh: '60', wsd: '2.0', pty: '없음' },
            { time: '1200', temp: '25', pop: '0', pcp: 0, pcp_label: '강수없음', reh: '58', wsd: '2.5', pty: '없음' },
          ],
        },
      ],
    },
  }
}

describe('summarizeActiveWarnings', () => {
  test('unavailable·특보없음·미매칭은 null', () => {
    expect(summarizeActiveWarnings(null)).toBeNull()
    expect(summarizeActiveWarnings(warningsResponse([], 'unavailable'))).toBeNull()
    expect(summarizeActiveWarnings(warningsResponse([]))).toBeNull()
    expect(summarizeActiveWarnings(warningsResponse([warningItem({ matched: false })]))).toBeNull()
  })

  test('매칭된 특보만 종류별 심각도로 요약', () => {
    const summary = summarizeActiveWarnings(warningsResponse([
      warningItem({ title: '폭염경보', kind: '폭염', level: '경보' }),
      warningItem({ title: '호우주의보', kind: '호우', level: '주의보' }),
      warningItem({ title: '강풍주의보', kind: '강풍', level: '주의보', matched: false }),
    ]))

    expect(summary).not.toBeNull()
    expect(summary?.heat).toBe('warning')
    expect(summary?.rain).toBe('watch')
    expect(summary?.wind).toBeNull() // 미매칭 특보는 제외
    expect(summary?.titles).toEqual(['폭염경보', '호우주의보'])
    expect(summary?.announcedAt).toBe('2026-07-23 18:30')
  })

  test('같은 종류는 경보가 주의보를 이긴다', () => {
    const summary = summarizeActiveWarnings(warningsResponse([
      warningItem({ title: '폭염주의보', kind: '폭염', level: '주의보' }),
      warningItem({ title: '폭염경보', kind: '폭염', level: '경보' }),
    ]))

    expect(summary?.heat).toBe('warning')
  })
})

describe('작업판단 카드 특보 반영', () => {
  test('폭염경보 → 냉해·고온 카드가 위험 톤 + 특보 근거·출처', () => {
    const active = summarizeActiveWarnings(warningsResponse([
      warningItem({ title: '폭염경보', kind: '폭염', level: '경보' }),
    ]))

    const cards = makeFarmWorkCards(calmFixture(), active)
    const temperature = cards.find((card) => card.title === '냉해·고온 위험')

    expect(temperature?.tone).toBe('risk')
    expect(temperature?.label).toBe('폭염경보 발효')
    expect(temperature?.detail).toContain('기상특보 폭염경보 발효 중')
    expect(temperature?.sourceIds).toContain('KMA_WARNING_LIVE')
    // 다른 카드는 평온한 기본 판단 유지
    expect(cards.find((card) => card.title === '방제 적합도')?.label).toBe('가능')
  })

  test('호우주의보 → 방제 회피 + 관수 보류·배수 점검 + 병해 격상', () => {
    const active = summarizeActiveWarnings(warningsResponse([
      warningItem({ title: '호우주의보', kind: '호우', level: '주의보' }),
    ]))

    const cards = makeFarmWorkCards(calmFixture(), active)
    const spray = cards.find((card) => card.title === '방제 적합도')
    const irrigation = cards.find((card) => card.title === '관수 필요도')
    const disease = cards.find((card) => card.title === '병해 위험')

    expect(spray?.tone).toBe('risk')
    expect(spray?.label).toBe('호우주의보 발효')
    expect(spray?.description).toContain('방제를 미루고')
    expect(irrigation?.label).toBe('보류 — 배수 점검')
    expect(irrigation?.tone).toBe('watch')
    expect(disease?.tone).toBe('watch')
    expect(disease?.detail).toContain('기상특보 호우주의보 발효 중')
  })

  test('강풍경보 → 방제 카드 비산 위험 회피', () => {
    const active = summarizeActiveWarnings(warningsResponse([
      warningItem({ title: '강풍경보', kind: '강풍', level: '경보' }),
    ]))

    const spray = makeFarmWorkCards(calmFixture(), active).find((card) => card.title === '방제 적합도')

    expect(spray?.tone).toBe('risk')
    expect(spray?.label).toBe('강풍경보 발효')
    expect(spray?.description).toContain('비산 위험')
    expect(spray?.sourceIds[0]).toBe('KMA_WARNING_LIVE')
  })

  test('태풍경보 → 방제·관수 모두 특보 반영', () => {
    const active = summarizeActiveWarnings(warningsResponse([
      warningItem({ title: '태풍경보', kind: '태풍', level: '경보' }),
    ]))

    const cards = makeFarmWorkCards(calmFixture(), active)

    expect(cards.find((card) => card.title === '방제 적합도')?.label).toBe('태풍경보 발효')
    expect(cards.find((card) => card.title === '관수 필요도')?.label).toBe('보류 — 배수 점검')
  })

  test('특보가 없으면 기존 판단 그대로 (하위 호환)', () => {
    const withoutArg = makeFarmWorkCards(calmFixture())
    const withNull = makeFarmWorkCards(calmFixture(), null)

    expect(withNull).toEqual(withoutArg)
    expect(applyWarningsToCards(withoutArg, null)).toEqual(withoutArg)
    expect(withoutArg.find((card) => card.title === '냉해·고온 위험')?.label).toBe('안정')
  })
})
