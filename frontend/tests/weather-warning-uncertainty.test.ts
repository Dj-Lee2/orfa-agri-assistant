import { describe, expect, test } from 'vitest'

import { warningApplicabilityGroups } from '../src/lib/weather-warning-contract'
import type { WeatherWarnings } from '../src/types/dashboard'

describe('weather warning uncertainty contract', () => {
  test('keeps provider regions that cannot be classified automatically', () => {
    const warnings: WeatherWarnings = {
      status: 'ok',
      source: '기상청',
      announced_at: '2026-08-30 08:00',
      region: { sido: '전라남도', sigungu: '나주시', has_match: false, has_unknown: true },
      warnings: [
        {
          title: '폭염주의보',
          kind: '폭염',
          level: '주의보',
          regions_text: '전라남도 일부',
          matched: false,
          matched_scope: '',
          matched_regions: [],
          applicability: 'unknown',
        },
      ],
    }

    const groups = warningApplicabilityGroups(warnings)

    expect(groups.matched).toHaveLength(0)
    expect(groups.unknown.map((item) => item.title)).toEqual(['폭염주의보'])
  })
})