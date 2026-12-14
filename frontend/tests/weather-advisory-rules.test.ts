import { describe, expect, test } from 'vitest'

import {
  aggregateRainMeasurements,
  collectNext24WeatherSlots,
  formatNumber,
  formatPrecipitation,
  makeDailyGuidance,
  makeFarmWorkCards,
  parseRainMeasurement,
  parseWeatherNumber,
  summarizeNext24Hours,
  WEATHER_ADVISORY_SOURCES,
} from '../src/lib/weather-advisory-rules.ts'
import type { PrecipitationMeasurement, WeatherAll } from '../src/types/dashboard'

describe('KMA 수치 파싱', () => {
  test('단위 붙은 문자열·음수·숫자 통과', () => {
    expect(parseWeatherNumber('12.3㎜')).toBe(12.3)
    expect(parseWeatherNumber('-5.2')).toBe(-5.2)
    expect(parseWeatherNumber(7)).toBe(7)
    expect(parseWeatherNumber('맑음')).toBeNull()
    expect(parseWeatherNumber(null)).toBeNull()
  })

  test('강수 표현은 정확값·범위·결측을 구분한다', () => {
    for (const numeric of [1e-7, 1e-12, Number.MIN_VALUE, 0.000000123456, Number.MAX_SAFE_INTEGER]) {
      expect(parseRainMeasurement(numeric)).toMatchObject({
        valueMm: numeric,
        lowerBoundMm: numeric,
        upperBoundMm: numeric,
        qualifier: 'exact',
        isMissing: false,
      })
    }
    for (const invalidNumeric of [Number.NaN, Number.POSITIVE_INFINITY, -1, Number.MAX_SAFE_INTEGER + 1, 1e20]) {
      expect(parseRainMeasurement(invalidNumeric)).toMatchObject({
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'invalid',
        isMissing: true,
      })
    }

    expect(parseRainMeasurement('강수없음')).toEqual({
      label: '강수없음',
      valueMm: 0,
      lowerBoundMm: 0,
      upperBoundMm: 0,
      qualifier: 'none',
      isMissing: false,
    })
    expect(parseRainMeasurement('1mm 미만')).toMatchObject({
      valueMm: null,
      lowerBoundMm: 0,
      upperBoundMm: 1,
      qualifier: 'less_than',
      isMissing: false,
    })
    expect(parseRainMeasurement('30.0~50.0mm')).toMatchObject({
      valueMm: null,
      lowerBoundMm: 30,
      upperBoundMm: 50,
      qualifier: 'range',
      isMissing: false,
    })
    expect(parseRainMeasurement('50.0mm 이상')).toMatchObject({
      valueMm: null,
      lowerBoundMm: 50,
      upperBoundMm: null,
      qualifier: 'at_least',
      isMissing: false,
    })
    expect(parseRainMeasurement('자료 없음')).toMatchObject({
      valueMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    expect(parseRainMeasurement(-0)).toEqual({
      label: '0mm',
      valueMm: 0,
      lowerBoundMm: 0,
      upperBoundMm: 0,
      qualifier: 'none',
      isMissing: false,
    })
    expect(parseRainMeasurement('확인 필요')).toMatchObject({
      valueMm: null,
      qualifier: 'invalid',
      isMissing: true,
    })

    const oversized = '9'.repeat(1000)
    for (const raw of [
      `${oversized}mm`,
      `${oversized}mm 미만`,
      `${oversized}~${oversized}mm`,
      `${oversized}mm 이상`,
    ]) {
      expect(parseRainMeasurement(raw)).toMatchObject({
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'invalid',
        isMissing: true,
      })
    }

    expect(parseRainMeasurement(`0.${'0'.repeat(400)}1mm`)).toMatchObject({
      valueMm: null,
      qualifier: 'invalid',
      isMissing: true,
    })

    const reversedRanges = [
      parseRainMeasurement('0.50000000000000004~0.5mm'),
      parseRainMeasurement({
        label: '0.50000000000000004~0.5mm',
        value_mm: null,
        lower_bound_mm: 0.5,
        upper_bound_mm: 0.5,
        qualifier: 'range',
        is_missing: false,
      }),
    ]
    for (const reversedRange of reversedRanges) {
      expect(reversedRange).toMatchObject({
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'invalid',
        isMissing: true,
      })
    }
    expect(aggregateRainMeasurements(reversedRanges)).toMatchObject({
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
  })

  test('강수 표시 문구는 범위와 결측을 0mm로 바꾸지 않는다', () => {
    expect(formatPrecipitation(parseRainMeasurement('강수없음'))).toBe('0mm')
    expect(formatPrecipitation(parseRainMeasurement('0.04mm'))).toBe('0.04mm')
    expect(formatPrecipitation(parseRainMeasurement('3.0mm'))).toBe('3mm')
    expect(formatPrecipitation(parseRainMeasurement('1mm 미만'))).toBe('1mm 미만')
    expect(formatPrecipitation(parseRainMeasurement('30.0~50.0mm'))).toBe('30~50mm')
    expect(formatPrecipitation(parseRainMeasurement('50.0mm 이상'))).toBe('50mm 이상')
    expect(formatPrecipitation(parseRainMeasurement('자료 없음'))).toBe('자료 없음')
    expect(formatPrecipitation({
      label: '최소 8mm 확인 · 일부 자료 없음',
      valueMm: null,
      lowerBoundMm: 8,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })).toBe('최소 8mm 확인 · 일부 자료 없음')

    const tinyExact = aggregateRainMeasurements([
      parseRainMeasurement('0.04mm'),
      parseRainMeasurement('0.04mm'),
    ])
    expect(tinyExact).toMatchObject({
      valueMm: 0.08,
      lowerBoundMm: 0.08,
      upperBoundMm: 0.08,
      qualifier: 'exact',
      isMissing: false,
    })
    expect(formatPrecipitation(tinyExact)).toBe('0.08mm')

    const decimalExact = aggregateRainMeasurements([
      parseRainMeasurement('0.1mm'),
      parseRainMeasurement('0.2mm'),
    ])
    expect(decimalExact.valueMm).toBe(0.3)
    expect(formatPrecipitation(decimalExact)).toBe('0.3mm')

    expect(formatPrecipitation(parseRainMeasurement('0.000000123456mm'))).toBe('0.000000123456mm')
    expect(formatPrecipitation(
      aggregateRainMeasurements([parseRainMeasurement('0.123456789~0.234567891mm')]),
    )).toBe('0.123456789~0.234567891mm')
  })

  test('부분 결측 집계는 알려진 형태별 하한만 보존하고 상한은 미확정으로 둔다', () => {
    const cases: Array<[string, number, string]> = [
      ['강수없음', 0, '일부 자료 없음'],
      ['1mm 미만', 0, '일부 자료 없음'],
      ['30~50mm', 30, '최소 30mm 확인 · 일부 자료 없음'],
      ['50mm 이상', 50, '최소 50mm 확인 · 일부 자료 없음'],
    ]

    for (const [knownValue, expectedLower, expectedLabel] of cases) {
      const partial = aggregateRainMeasurements([
        parseRainMeasurement(knownValue),
        parseRainMeasurement('자료 없음'),
      ])
      expect(partial).toMatchObject({
        valueMm: null,
        lowerBoundMm: expectedLower,
        upperBoundMm: null,
        qualifier: 'missing',
        isMissing: true,
      })
      expect(formatPrecipitation(partial)).toBe(expectedLabel)
    }
  })

  test('임계값 경계의 부분 결측 lower는 중첩 집계에서도 동일하게 합성된다', () => {
    const measurements = [
      parseRainMeasurement('0.499999999999mm'),
      parseRainMeasurement('0.0000000000004mm'),
      parseRainMeasurement('자료 없음'),
      parseRainMeasurement('0.0000000000012mm'),
    ]

    const flat = aggregateRainMeasurements(measurements)
    const nested = aggregateRainMeasurements([
      aggregateRainMeasurements(measurements.slice(0, 2)),
      ...measurements.slice(2),
    ])

    expect(nested.lowerBoundMm).toBe(flat.lowerBoundMm)
    expect(formatPrecipitation(nested)).toBe(formatPrecipitation(flat))
    expect(flat.lowerBoundMm).toBeGreaterThan(0.5)

    const stress = [
      '0.3mm',
      '99999999999.4mm',
      '99999999999.4mm',
      '0.000000123456mm',
      '자료 없음',
      '99999999999.4mm',
      '자료 없음',
      '50mm 이상',
    ].map((value) => parseRainMeasurement(value))
    const stressFlat = aggregateRainMeasurements(stress)
    const stressNested = aggregateRainMeasurements([
      aggregateRainMeasurements(stress.slice(0, 4)),
      ...stress.slice(4),
    ])
    expect(stressNested).toEqual(stressFlat)
    expect(stressFlat.lowerBoundMm).toBe(Number('300000000048.500000123456'))

    expect(Object.keys(flat).sort()).toEqual([
      'isMissing',
      'label',
      'lowerBoundMm',
      'qualifier',
      'upperBoundMm',
      'valueMm',
    ])
    expect(JSON.parse(JSON.stringify(flat))).toEqual(flat)

    const serializedBoundary = [
      parseRainMeasurement('1.8945903005591132mm'),
      parseRainMeasurement('2.4595495194885393mm'),
      parseRainMeasurement('0.6458601799523482mm'),
    ]
    const serializedFlat = aggregateRainMeasurements(serializedBoundary)
    const serializedIntermediate = JSON.parse(JSON.stringify(
      aggregateRainMeasurements(serializedBoundary.slice(0, 2)),
    ))
    const serializedNested = aggregateRainMeasurements([
      serializedIntermediate,
      serializedBoundary[2],
    ])
    expect(serializedNested).toEqual(serializedFlat)
    expect((serializedNested.lowerBoundMm ?? 0) > 5).toBe((serializedFlat.lowerBoundMm ?? 0) > 5)
  })

  test('decimal carry로 512자리를 넘은 집계 label도 JSON 재집계에서 닫혀 있다', () => {
    const atom = `900719925474099.${'0'.repeat(496)}1`
    expect([...atom].filter((character) => /\d/.test(character))).toHaveLength(512)

    const cases: Array<[string, 'exact' | 'less_than' | 'range' | 'at_least']> = [
      [`${atom}mm`, 'exact'],
      [`${atom}mm 미만`, 'less_than'],
      [`0~${atom}mm`, 'range'],
      [`${atom}mm 이상`, 'at_least'],
    ]
    for (const [raw, expectedQualifier] of cases) {
      const parsed = parseRainMeasurement(raw)
      expect(parsed.qualifier).toBe(expectedQualifier)

      const aggregated = aggregateRainMeasurements([parsed, parsed])
      expect(aggregated.qualifier).toBe(expectedQualifier)
      expect([...aggregated.label].filter((character) => /\d/.test(character)).length).toBeGreaterThan(512)

      const roundtripped = aggregateRainMeasurements([
        JSON.parse(JSON.stringify(aggregated)),
      ])
      expect(roundtripped).toEqual(aggregated)
    }

    const maxStructuredLabel = `9007199254740990.${'0'.repeat(1023)}1mm`
    const maxStructured = parseRainMeasurement({
      label: maxStructuredLabel,
      value_mm: 9007199254740990,
      lower_bound_mm: 9007199254740990,
      upper_bound_mm: 9007199254740990,
      qualifier: 'exact',
      is_missing: false,
    })
    expect(maxStructured.qualifier).toBe('exact')
    expect(aggregateRainMeasurements([maxStructured])).toEqual(maxStructured)

    const tooWideStructured = parseRainMeasurement({
      label: `0${maxStructuredLabel}`,
      value_mm: 9007199254740990,
      lower_bound_mm: 9007199254740990,
      upper_bound_mm: 9007199254740990,
      qualifier: 'exact',
      is_missing: false,
    })
    expect(tooWideStructured).toMatchObject({ qualifier: 'invalid', isMissing: true })
  })

  test('구조화 강수 객체의 비유한수·bool·문자열을 exact로 신뢰하지 않는다', () => {
    for (const value of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, true, '7']) {
      const malformed = {
        label: 'bad',
        value_mm: value,
        lower_bound_mm: value,
        upper_bound_mm: value,
        qualifier: 'exact',
        is_missing: false,
      } as unknown as PrecipitationMeasurement
      expect(parseRainMeasurement(malformed)).toMatchObject({
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'invalid',
        isMissing: true,
      })
    }

    const invalidFlag = {
      label: 'bad flag',
      value_mm: 7,
      lower_bound_mm: 7,
      upper_bound_mm: 7,
      qualifier: 'exact',
      is_missing: 'false',
    } as unknown as PrecipitationMeasurement
    expect(parseRainMeasurement(invalidFlag)).toMatchObject({
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'invalid',
      isMissing: true,
    })

    expect(parseRainMeasurement({
      label: '최소 8mm 확인 · 일부 자료 없음',
      value_mm: null,
      lower_bound_mm: 8,
      upper_bound_mm: null,
      is_missing: true,
    } as unknown as PrecipitationMeasurement)).toMatchObject({
      label: '최소 8mm 확인 · 일부 자료 없음',
      valueMm: null,
      lowerBoundMm: 8,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    expect(parseRainMeasurement({
      label: 'incomplete',
      value_mm: 3,
      lower_bound_mm: 3,
      upper_bound_mm: 3,
      is_missing: false,
    } as unknown as PrecipitationMeasurement)).toMatchObject({
      label: 'incomplete',
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'invalid',
      isMissing: true,
    })

    const partial = {
      label: '최소 8mm 확인 · 일부 자료 없음',
      value_mm: Number.NaN,
      lower_bound_mm: 8,
      upper_bound_mm: Number.POSITIVE_INFINITY,
      qualifier: 'missing',
      is_missing: true,
    } as PrecipitationMeasurement
    expect(parseRainMeasurement(partial)).toMatchObject({
      valueMm: null,
      lowerBoundMm: 8,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    for (const spoofed of [
      {
        label: '100000000000000000001mm',
        value_mm: 1e20,
        lower_bound_mm: 1e20,
        upper_bound_mm: 1e20,
        qualifier: 'exact',
        is_missing: false,
      },
      {
        label: '9007199254740993mm',
        value_mm: Number.MAX_SAFE_INTEGER + 1,
        lower_bound_mm: Number.MAX_SAFE_INTEGER + 1,
        upper_bound_mm: Number.MAX_SAFE_INTEGER + 1,
        qualifier: 'exact',
        is_missing: false,
      },
      {
        label: `${Number.MAX_SAFE_INTEGER}.00000000000000004mm`,
        value_mm: Number.MAX_SAFE_INTEGER,
        lower_bound_mm: Number.MAX_SAFE_INTEGER,
        upper_bound_mm: Number.MAX_SAFE_INTEGER,
        qualifier: 'exact',
        is_missing: false,
      },
      {
        label: 'bad exact label',
        value_mm: 7,
        lower_bound_mm: 7,
        upper_bound_mm: 7,
        qualifier: 'exact',
        is_missing: false,
      },
    ] as PrecipitationMeasurement[]) {
      expect(parseRainMeasurement(spoofed)).toMatchObject({
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'invalid',
        isMissing: true,
      })
      expect(aggregateRainMeasurements([parseRainMeasurement(spoofed)])).toMatchObject({
        qualifier: 'missing',
        isMissing: true,
      })
    }

    const maxSafe = parseRainMeasurement(`${Number.MAX_SAFE_INTEGER}mm`)
    expect(maxSafe.qualifier).toBe('exact')
    expect(parseRainMeasurement(`${Number.MAX_SAFE_INTEGER + 1}mm`).qualifier).toBe('invalid')
    expect(parseRainMeasurement(`${Number.MAX_SAFE_INTEGER}.00000000000000004mm`).qualifier).toBe('invalid')
    const expectedOverflow = {
      label: '강수량 집계 범위 초과',
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    }
    expect(aggregateRainMeasurements([maxSafe, parseRainMeasurement('1mm')])).toEqual(expectedOverflow)
    expect(aggregateRainMeasurements([
      aggregateRainMeasurements([maxSafe]),
      parseRainMeasurement('1mm'),
    ])).toEqual(expectedOverflow)

    const overflowInputs = [
      maxSafe,
      parseRainMeasurement('0.08mm'),
      parseRainMeasurement('자료 없음'),
    ]
    const overflowFlat = aggregateRainMeasurements(overflowInputs)
    const overflowLeft = aggregateRainMeasurements([
      aggregateRainMeasurements(overflowInputs.slice(0, 2)),
      overflowInputs[2],
    ])
    const overflowRight = aggregateRainMeasurements([
      overflowInputs[0],
      aggregateRainMeasurements(overflowInputs.slice(1)),
    ])
    const overflowRoundtrip = aggregateRainMeasurements([
      JSON.parse(JSON.stringify(overflowLeft)),
      parseRainMeasurement('0.04mm'),
    ])
    expect(overflowFlat).toEqual(expectedOverflow)
    expect(overflowLeft).toEqual(expectedOverflow)
    expect(overflowRight).toEqual(expectedOverflow)
    expect(overflowRoundtrip).toEqual(expectedOverflow)
    expect(formatPrecipitation(overflowRoundtrip)).toBe('자료 없음')

    const forgedOverflow = {
      label: '강수량 집계 범위 초과',
      value_mm: null,
      lower_bound_mm: null,
      upper_bound_mm: null,
      qualifier: 'missing',
      is_missing: true,
      extra: 'forged',
    } as unknown as PrecipitationMeasurement
    const forgedAggregate = aggregateRainMeasurements([
      parseRainMeasurement(forgedOverflow),
      parseRainMeasurement('0.08mm'),
    ])
    expect(forgedAggregate).toMatchObject({
      label: '최소 0.08mm 확인 · 일부 자료 없음',
      valueMm: null,
      lowerBoundMm: 0.08,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    const forgedInternalAggregate = aggregateRainMeasurements([
      {
        ...expectedOverflow,
        extra: 'forged',
      } as unknown as ReturnType<typeof parseRainMeasurement>,
      parseRainMeasurement('0.08mm'),
    ])
    expect(forgedInternalAggregate).toMatchObject({
      label: '최소 0.08mm 확인 · 일부 자료 없음',
      valueMm: null,
      lowerBoundMm: 0.08,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    const boundedUpperOverflow = aggregateRainMeasurements([
      parseRainMeasurement(`1~${Number.MAX_SAFE_INTEGER}mm`),
      parseRainMeasurement('1~1mm'),
    ])
    expect(boundedUpperOverflow).toEqual({
      label: '강수량 집계 상한 범위 초과 · 최소 2mm 확인',
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    const unbounded = parseRainMeasurement('6mm 이상')
    const missing = parseRainMeasurement('자료 없음')
    const flatUnbounded = aggregateRainMeasurements([
      parseRainMeasurement(`1~${Number.MAX_SAFE_INTEGER}mm`),
      parseRainMeasurement('1~1mm'),
      unbounded,
    ])
    expect(aggregateRainMeasurements([boundedUpperOverflow, unbounded])).toEqual(flatUnbounded)
    expect(flatUnbounded).toEqual({
      label: '8mm 이상',
      valueMm: null,
      lowerBoundMm: 8,
      upperBoundMm: null,
      qualifier: 'at_least',
      isMissing: false,
    })
    const flatMissing = aggregateRainMeasurements([
      parseRainMeasurement(`1~${Number.MAX_SAFE_INTEGER}mm`),
      parseRainMeasurement('1~1mm'),
      missing,
    ])
    expect(aggregateRainMeasurements([boundedUpperOverflow, missing])).toEqual(flatMissing)
    expect(flatMissing).toEqual({
      label: '최소 2mm 확인 · 일부 자료 없음',
      valueMm: null,
      lowerBoundMm: 2,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    const boundedRoundtrip = parseRainMeasurement({
      label: boundedUpperOverflow.label,
      value_mm: boundedUpperOverflow.valueMm,
      lower_bound_mm: boundedUpperOverflow.lowerBoundMm,
      upper_bound_mm: boundedUpperOverflow.upperBoundMm,
      qualifier: boundedUpperOverflow.qualifier,
      is_missing: boundedUpperOverflow.isMissing,
    })
    expect(aggregateRainMeasurements([boundedRoundtrip, unbounded])).toEqual(flatUnbounded)
    for (const injected of [
      parseRainMeasurement('강수량 집계 범위 초과'),
      parseRainMeasurement('강수량 집계 상한 범위 초과 · 최소 2mm 확인'),
    ]) {
      expect(aggregateRainMeasurements([injected])).toEqual({
        label: '자료 없음',
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'missing',
        isMissing: true,
      })
    }
    expect(parseRainMeasurement({
      label: 7,
      value_mm: 7,
      lower_bound_mm: 7,
      upper_bound_mm: 7,
      qualifier: 'exact',
      is_missing: false,
    } as unknown as PrecipitationMeasurement)).toMatchObject({
      label: '',
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'invalid',
      isMissing: true,
    })
    expect(aggregateRainMeasurements([parseRainMeasurement({
      label: '강수량 집계 범위 초과',
      value_mm: 0,
      lower_bound_mm: 0,
      upper_bound_mm: 0,
      qualifier: 'missing',
      is_missing: true,
    })])).toEqual({
      label: '일부 자료 없음',
      valueMm: null,
      lowerBoundMm: 0,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    const hugeExactText = `1${'0'.repeat(308)}`
    const tinyText = `0.${'0'.repeat(323)}5`
    const hugeExact = parseRainMeasurement(`${hugeExactText}mm`)
    const tinyExact = parseRainMeasurement(`${tinyText}mm`)
    const hugeFlat = aggregateRainMeasurements([hugeExact, tinyExact])
    const hugeNested = aggregateRainMeasurements([
      aggregateRainMeasurements([hugeExact]),
      tinyExact,
    ])
    expect(hugeNested).toEqual(hugeFlat)
    expect(hugeFlat).toMatchObject({
      valueMm: null,
      lowerBoundMm: Number.MIN_VALUE,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    const huge = parseRainMeasurement(`1${'0'.repeat(308)}mm`)
    const overflowing = aggregateRainMeasurements([huge, huge])
    expect(overflowing).toMatchObject({
      valueMm: null,
      lowerBoundMm: null,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    const hugeText = `1${'0'.repeat(308)}`
    for (const boundedInputs of [
      [parseRainMeasurement(`1~${hugeText}mm`), parseRainMeasurement(`1~${hugeText}mm`)],
      [parseRainMeasurement(`${hugeText}mm 미만`), parseRainMeasurement(`${hugeText}mm 미만`)],
    ]) {
      expect(aggregateRainMeasurements(boundedInputs)).toMatchObject({
        label: '자료 없음',
        valueMm: null,
        lowerBoundMm: null,
        upperBoundMm: null,
        qualifier: 'missing',
        isMissing: true,
      })
    }
  })

  test('formatNumber는 소수 1자리 반올림', () => {
    expect(formatNumber(12.34, '㎜')).toBe('12.3㎜')
    expect(formatNumber(null)).toBe('-')
  })
})

// 기준시각(base_date/base_time)을 고정한 결정적 픽스처.
// daily 슬롯과 hourly가 같은 시각을 가리키면 hourly가 이긴다(중복 제거 검증).
function fixture(): WeatherAll {
  return {
    now: { base_date: '20260722', base_time: '0600', data: { T1H: '22', REH: '80', WSD: '2.0' } },
    hourly: {
      base_date: '20260722',
      base_time: '0600',
      items: [
        { date: '20260722', time: '0700', temp: '23', rain1h: '1.5', humidity: '85', wind: '3.1', pty: '비' },
        { date: '20260722', time: '0800', temp: '24', rain1h: '강수없음', humidity: '78', wind: '4.0', pty: '없음' },
      ],
    },
    daily: {
      base_date: '20260722',
      base_time: '0500',
      days: [
        {
          date: '20260722',
          pcp_total: 0,
          pcp_total_label: '강수없음',
          reh_avg: 80,
          wsd_max: 5,
          pop_max: 70,
          tmn: '21',
          tmx: '29',
          slots: [
            // hourly와 같은 07시 슬롯: hourly 값(1.5mm)이 우선해야 함
            { time: '0700', temp: '22', pcp: '5.0', pcp_label: '5.0mm', reh: '90', wsd: '2.5', pty: '비', pop: '70' },
            { time: '1000', temp: '27', pcp: '강수없음', pcp_label: '강수없음', reh: '60', wsd: '5.5', pty: '없음', pop: '20' },
          ],
        },
      ],
    },
  } as unknown as WeatherAll
}

describe('24시간 요약', () => {
  test('daily·hourly 슬롯 병합 시 유효한 hourly 강수량이 우선한다', () => {
    const slots = collectNext24WeatherSlots(fixture())
    const seven = slots.find((slot) => slot.key === '20260722-0700')
    expect(seven?.source).toBe('hourly')
    expect(seven?.rain).toBe(1.5)
  })

  test('같은 시각 hourly 강수량이 결측이면 daily의 확인된 하한과 결측 사실을 함께 보존한다', () => {
    const data = fixture()
    data.hourly.items[0] = { ...data.hourly.items[0], rain1h: '자료 없음' }

    const seven = collectNext24WeatherSlots(data).find((slot) => slot.key === '20260722-0700')
    expect(seven?.source).toBe('hourly')
    expect(seven?.rain).toBeNull()
    expect(seven?.rainMeasurement).toMatchObject({
      valueMm: null,
      lowerBoundMm: 5,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    expect(formatPrecipitation(seven!.rainMeasurement)).toBe('최소 5mm 확인 · 일부 자료 없음')

    expect(summarizeNext24Hours(data).rain24Measurement).toMatchObject({
      valueMm: null,
      lowerBoundMm: 5,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    data.hourly.items[0] = {
      ...data.hourly.items[0],
      rain1h_measurement: {
        label: '최소 3mm 확인 · 일부 자료 없음',
        value_mm: null,
        lower_bound_mm: 3,
        upper_bound_mm: null,
        qualifier: 'missing',
        is_missing: true,
      },
    }
    const partialHourly = collectNext24WeatherSlots(data).find((slot) => slot.key === '20260722-0700')
    expect(partialHourly?.rainMeasurement.lowerBoundMm).toBe(3)
  })

  test('강수 합·젖음 신호·풍속 범위 집계', () => {
    const summary = summarizeNext24Hours(fixture())
    // 07시 hourly 1.5 + 08시 0 + 10시 0 = 1.5
    expect(summary.rain24).toBeCloseTo(1.5)
    expect(summary.wetSignalCount).toBe(1)
    expect(summary.windMax).toBe(5.5)
    expect(summary.maxTemp).toBe(29)
    expect(summary.popMax).toBe(70)
    expect(summary.slots.length).toBeGreaterThanOrEqual(3)
  })

  test('정확 강수 요약과 방제 임계값 판단은 소수 정밀도를 다시 반올림하지 않는다', () => {
    const data = fixture()
    data.daily.days = []
    data.now = { status: 'ok', base_date: '20260722', base_time: '0600', data: { T1H: '24', REH: '60', WSD: '2.0' } }
    data.hourly.items = [
      { date: '20260722', time: '0700', temp: '24', rain1h: '0.04mm', humidity: '60', wind: '2.0', pty: '없음' },
    ]
    expect(summarizeNext24Hours(data).rain24).toBe(0.04)

    data.hourly.items[0] = { ...data.hourly.items[0], rain1h: '0.54mm' }
    const summary = summarizeNext24Hours(data)
    expect(summary.rain24).toBe(0.54)
    expect(summary.rain24Measurement.valueMm).toBe(0.54)
    expect(makeFarmWorkCards(data).find((card) => card.title === '방제 적합도')).toMatchObject({
      label: '피하기',
      tone: 'risk',
    })

    data.hourly.items = [
      { ...data.hourly.items[0], time: '0700', rain1h: '0.5mm' },
      { ...data.hourly.items[0], time: '0800', rain1h: '0.00000000000000004mm' },
    ]
    const roundedBoundary = summarizeNext24Hours(data)
    expect(roundedBoundary.rain24).toBe(0.5)
    expect(formatPrecipitation(roundedBoundary.rain24Measurement)).toBe('0.50000000000000004mm')
    expect(makeFarmWorkCards(data).find((card) => card.title === '방제 적합도')).toMatchObject({
      label: '피하기',
      tone: 'risk',
    })

    const serializedTotal = JSON.parse(JSON.stringify(aggregateRainMeasurements([
      parseRainMeasurement('1.8945903005591132mm'),
      parseRainMeasurement('2.4595495194885393mm'),
      parseRainMeasurement('0.6458601799523482mm'),
    ])))
    expect(makeDailyGuidance({
      date: '20260722',
      pcp_total: serializedTotal.valueMm,
      pcp_total_label: serializedTotal.label,
      pcp_total_measurement: {
        label: serializedTotal.label,
        value_mm: serializedTotal.valueMm,
        lower_bound_mm: serializedTotal.lowerBoundMm,
        upper_bound_mm: serializedTotal.upperBoundMm,
        qualifier: serializedTotal.qualifier,
        is_missing: serializedTotal.isMissing,
      },
      pop_max: 0,
      tmn: null,
      tmx: null,
      reh_avg: null,
      wsd_max: null,
      sky_noon: null,
      pty_noon: null,
      slots: [],
    })).toMatchObject({ tone: 'risk', title: '작업 조정 필요' })
  })

  test('범위·상한·부분 결측 강수는 정확한 24시간 합계로 계산하지 않고 확인된 하한은 보존한다', () => {
    const data = fixture()
    data.hourly.items = [
      { ...data.hourly.items[0], rain1h: '3.0mm' },
      { ...data.hourly.items[1], rain1h: '30.0~50.0mm' },
    ]

    const bounded = summarizeNext24Hours(data)
    expect(bounded.rain24).toBeNull()
    expect(bounded.rain24Measurement).toMatchObject({
      valueMm: null,
      lowerBoundMm: 33,
      upperBoundMm: 53,
      qualifier: 'range',
      isMissing: false,
    })

    data.hourly.items[1] = { ...data.hourly.items[1], rain1h: '자료 없음' }
    const missing = summarizeNext24Hours(data)
    expect(missing.rain24).toBeNull()
    expect(missing.rain24Measurement).toMatchObject({
      valueMm: null,
      lowerBoundMm: 3,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    expect(formatPrecipitation(missing.rain24Measurement)).toBe('최소 3mm 확인 · 일부 자료 없음')

    data.hourly.items = [
      { ...data.hourly.items[0], rain1h: '0.04mm' },
      { ...data.hourly.items[1], rain1h: '0.04mm' },
      { ...data.hourly.items[1], time: '0900', rain1h: '자료 없음' },
    ]
    const preciseMissing = summarizeNext24Hours(data)
    expect(preciseMissing.rain24Measurement).toMatchObject({
      valueMm: null,
      lowerBoundMm: 0.08,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })
    expect(formatPrecipitation(preciseMissing.rain24Measurement)).toBe('최소 0.08mm 확인 · 일부 자료 없음')
  })

  test('부분 결측이어도 확인된 강수 하한으로 방제·관수·일별 위험을 낮추지 않는다', () => {
    const data = fixture()
    data.daily.days = []
    data.hourly.items = [
      { date: '20260722', time: '0700', temp: '24', rain1h: '8mm', humidity: '90', wind: '2.0', pty: '비' },
      { date: '20260722', time: '0800', temp: '25', rain1h: '자료 없음', humidity: '90', wind: '2.0', pty: '없음' },
    ]

    const summary = summarizeNext24Hours(data)
    expect(summary.rain24Measurement).toMatchObject({
      valueMm: null,
      lowerBoundMm: 8,
      upperBoundMm: null,
      qualifier: 'missing',
      isMissing: true,
    })

    const cards = makeFarmWorkCards(data)
    expect(cards.find((card) => card.title === '방제 적합도')).toMatchObject({ label: '피하기', tone: 'risk' })
    expect(cards.find((card) => card.title === '방제 적합도')?.detail).toContain('최소 8mm 확인 · 일부 자료 없음')
    expect(cards.find((card) => card.title === '관수 필요도')).toMatchObject({ label: '보류', tone: 'good' })
    expect(cards.find((card) => card.title === '관수 필요도')?.detail).toContain('최소 8mm 확인 · 일부 자료 없음')
    expect(cards.find((card) => card.title === '병해 위험')).toMatchObject({ label: '예찰 강화', tone: 'risk' })
    expect(cards.find((card) => card.title === '병해 위험')?.detail).toContain('최소 8mm 확인 · 일부 자료 없음')

    const guidance = makeDailyGuidance({
      date: '20260722',
      pcp_total: null,
      pcp_total_label: '최소 8mm 확인 · 일부 자료 없음',
      pcp_total_measurement: {
        label: '최소 8mm 확인 · 일부 자료 없음',
        value_mm: null,
        lower_bound_mm: 8,
        upper_bound_mm: null,
        qualifier: 'missing',
        is_missing: true,
      },
      pop_max: 0,
      tmn: null,
      tmx: null,
      sky_noon: null,
      pty_noon: null,
      slots: [],
    })
    expect(guidance.tone).toBe('risk')
    expect(guidance.detail).toContain('방제·수확은 강수 뒤로 조정')
    expect(guidance.detail).toContain('일부 강수량 자료 확인 필요')
  })

  test('결측 강수라도 강수확률이 높으면 일별 작업 위험을 우선한다', () => {
    const guidance = makeDailyGuidance({
      date: '20260722',
      pcp_total: null,
      pcp_total_label: '자료 없음',
      pcp_total_measurement: {
        label: '자료 없음', value_mm: null, lower_bound_mm: null, upper_bound_mm: null,
        qualifier: 'missing', is_missing: true,
      },
      pop_max: 80,
      tmn: null,
      tmx: null,
      sky_noon: null,
      pty_noon: null,
      slots: [],
    })
    expect(guidance.tone).toBe('risk')
    expect(guidance.detail).toContain('방제·수확은 강수 뒤로 조정')
  })

  test('강수 결측은 방제·관수·병해를 안전으로 판정하지 않는다', () => {
    const data: WeatherAll = {
      status: 'ok',
      label: '전라남도 나주시 송월동',
      nx: 56,
      ny: 71,
      now: { status: 'ok', base_date: '20260722', base_time: '0600', data: { T1H: '24', REH: '60', WSD: '2.0' } },
      hourly: {
        status: 'ok',
        base_date: '20260722',
        base_time: '0600',
        items: [
          { date: '20260722', time: '0700', temp: '24', rain1h: '자료 없음', humidity: '60', wind: '2.0', pty: '없음' },
          { date: '20260722', time: '0800', temp: '25', rain1h: '자료 없음', humidity: '60', wind: '2.0', pty: '없음' },
        ],
      },
      daily: { status: 'ok', base_date: '20260722', base_time: '0500', days: [] },
    }

    const cards = makeFarmWorkCards(data)
    expect(cards.find((card) => card.title === '방제 적합도')?.label).toBe('강수 확인 필요')
    expect(cards.find((card) => card.title === '관수 필요도')?.label).toBe('강수 확인 필요')
    expect(cards.find((card) => card.title === '병해 위험')?.label).toBe('강수 확인 필요')
  })

  test('PTY 강수 형태와 정량 0mm가 충돌하면 작업 판단을 안전으로 분류하지 않는다', () => {
    const data: WeatherAll = {
      status: 'ok',
      label: '전라남도 나주시 송월동',
      nx: 56,
      ny: 71,
      now: { status: 'ok', base_date: '20260814', base_time: '1700', data: { T1H: '25', REH: '60', WSD: '2.0' } },
      hourly: {
        status: 'ok',
        base_date: '20260814',
        base_time: '1700',
        items: [
          { date: '20260814', time: '1800', temp: '25', rain1h: '0.00mm', humidity: '60', wind: '2.0', pty: '소나기' },
        ],
      },
      daily: { status: 'ok', base_date: '20260814', base_time: '1700', days: [] },
    }

    expect(parseRainMeasurement('0.00mm')).toMatchObject({ valueMm: 0, qualifier: 'exact', isMissing: false })
    const summary = summarizeNext24Hours(data)
    expect(summary.rain24).toBe(0)
    expect(summary.wetSignalCount).toBe(1)

    const cards = makeFarmWorkCards(data)
    for (const title of ['방제 적합도', '관수 필요도', '병해 위험']) {
      expect(cards.find((card) => card.title === title)?.label).toBe('강수 확인 필요')
      expect(cards.find((card) => card.title === title)?.tone).toBe('watch')
    }

    const guidance = makeDailyGuidance({
      date: '20260814',
      pcp_total: 0,
      pcp_total_label: '0.00mm',
      pop_max: 0,
      tmn: '20',
      tmx: '25',
      sky_noon: '흐림',
      pty_noon: '소나기',
      slots: [
        { time: '1800', pcp: 0, pcp_label: '0.00mm', pty: '소나기' },
      ],
    })
    expect(guidance.tone).toBe('watch')
    expect(guidance.detail).toContain('강수 형태 예보 확인 후 작업 판단')
  })

  test('PTY와 1mm 미만 범위는 정량 0mm 충돌로 오인하지 않는다', () => {
    const data: WeatherAll = {
      status: 'ok',
      label: '전라남도 나주시 송월동',
      nx: 56,
      ny: 71,
      now: { status: 'ok', base_date: '20260814', base_time: '1700', data: { T1H: '25', REH: '60', WSD: '2.0' } },
      hourly: {
        status: 'ok',
        base_date: '20260814',
        base_time: '1700',
        items: [
          { date: '20260814', time: '1800', temp: '25', rain1h: '1mm 미만', humidity: '60', wind: '2.0', pty: '소나기' },
        ],
      },
      daily: { status: 'ok', base_date: '20260814', base_time: '1700', days: [] },
    }

    const summary = summarizeNext24Hours(data)
    expect(summary.rain24Measurement).toMatchObject({
      qualifier: 'less_than',
      lowerBoundMm: 0,
      upperBoundMm: 1,
      isMissing: false,
    })
    expect(formatPrecipitation(summary.rain24Measurement)).toBe('1mm 미만')
    const cards = makeFarmWorkCards(data)
    expect(cards.find((card) => card.title === '방제 적합도')).toMatchObject({ label: '강수 확인 필요', tone: 'watch' })
    expect(cards.find((card) => card.title === '방제 적합도')?.detail).toContain('1mm 미만')
    expect(cards.find((card) => card.title === '관수 필요도')).toMatchObject({ label: '토양수분 점검', tone: 'watch' })
    expect(cards.find((card) => card.title === '병해 위험')).toMatchObject({ label: '주의', tone: 'watch' })

    const guidance = makeDailyGuidance({
      date: '20260814',
      pcp_total: null,
      pcp_total_label: '1mm 미만',
      pop_max: 0,
      tmn: '20',
      tmx: '25',
      sky_noon: '흐림',
      pty_noon: '소나기',
      slots: [
        { time: '1800', pcp: null, pcp_label: '1mm 미만', pty: '소나기' },
      ],
    })
    expect(guidance.tone).toBe('watch')
    expect(guidance.detail).toContain('강수량 범위 확인 후 작업 판단')
  })

  test('작업 판단 카드는 톤이 유효한 형태로 생성된다', () => {
    const cards = makeFarmWorkCards(fixture())
    expect(cards.length).toBeGreaterThanOrEqual(3)
    for (const card of cards) {
      expect(card.title.length).toBeGreaterThan(0)
      expect(['good', 'watch', 'risk']).toContain(card.tone)
      expect(card.description.length).toBeGreaterThan(0)
      expect(card.sourceIds.length).toBeGreaterThan(0)
      // 근거는 국내 기관 자료가 하나 이상 있어야 한다 — 해외 자료만으로 판단 근거를 대지 않는다(2026-11)
      const domestic = card.sourceIds.filter((id) => WEATHER_ADVISORY_SOURCES.find((s) => s.id === id && !s.foreign))
      expect(domestic.length, card.title).toBeGreaterThan(0)
    }
  })

  test('모든 근거 id가 목록에 있고, 해외 자료는 foreign 표시가 있다', () => {
    const ids = new Set(WEATHER_ADVISORY_SOURCES.map((s) => s.id))
    for (const card of makeFarmWorkCards(fixture())) for (const id of card.sourceIds) expect(ids.has(id), id).toBe(true)
    for (const s of WEATHER_ADVISORY_SOURCES) expect(Boolean(s.foreign), s.id).toBe(!/\.(go|re)\.kr\//.test(s.url))
  })
})

describe('낙뢰 신호 — 기상청 초단기예보 LGT(kA, 0=없음)', () => {
  test('LGT 슬롯이 1개라도 있으면 위험 카드가 맨 앞에 추가된다', () => {
    const data = fixture()
    data.hourly.items[0] = { ...data.hourly.items[0], lgt: '15', lgt_label: '낙뢰 15kA' }

    const summary = summarizeNext24Hours(data)
    expect(summary.lightningSlotCount).toBe(1)

    const cards = makeFarmWorkCards(data)
    const lightning = cards.find((card) => card.title === '낙뢰 위험')
    expect(cards[0]).toBe(lightning)
    expect(lightning?.tone).toBe('risk')
    expect(lightning?.label).toBe('작업 중단')
    expect(lightning?.detail).toContain('초단기예보 LGT')
  })

  test('LGT가 0(없음)이거나 미제공이면 낙뢰 카드가 생기지 않는다', () => {
    const zero = fixture()
    zero.hourly.items[0] = { ...zero.hourly.items[0], lgt: '0', lgt_label: '없음' }
    expect(makeFarmWorkCards(zero).some((card) => card.title === '낙뢰 위험')).toBe(false)

    const absent = fixture()
    expect(summarizeNext24Hours(absent).lightningSlotCount).toBe(0)
    expect(makeFarmWorkCards(absent)).toHaveLength(4)
  })
})
