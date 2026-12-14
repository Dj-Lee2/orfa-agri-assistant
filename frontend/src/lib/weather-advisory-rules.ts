import type {
  PrecipitationMeasurement,
  PrecipitationQualifier,
  WeatherAll,
  WeatherDayItem,
  WeatherHourItem,
  WeatherWarnings,
} from '../types/dashboard'

export type AdvisoryTone = 'good' | 'watch' | 'risk'

export interface AdvisoryCard {
  title: string
  label: string
  marker: string
  tone: AdvisoryTone
  description: string
  detail: string
  sourceIds: string[]
}

export interface DailyGuidance {
  date: string
  tone: AdvisoryTone
  title: string
  detail: string
}

export interface WeatherAdvisorySource {
  id: string
  label: string
  organization: string
  url: string
  summary: string
  /** 해외 자료 — 화면에서 국내 자료 뒤 '해외 참고'로 따로 보인다(2026-11: 농민에게 국내 기관 근거를 먼저) */
  foreign?: boolean
}

/** 국내 자료 먼저, 해외 자료는 뒤로 — 판단 근거·출처 목록 공통 */
export function splitAdvisorySources(sources: WeatherAdvisorySource[]) {
  return { domestic: sources.filter((s) => !s.foreign), foreign: sources.filter((s) => s.foreign) }
}

export interface WeatherAdvisoryRuleNote {
  title: string
  summary: string
  sourceIds: string[]
}

export interface RainMeasurement {
  label: string
  valueMm: number | null
  lowerBoundMm: number | null
  upperBoundMm: number | null
  qualifier: PrecipitationQualifier
  isMissing: boolean
}

type DecimalTerm = readonly [coefficient: bigint, exponent: number]

interface RainDecimalTerms {
  valueMm: DecimalTerm | null
  lowerBoundMm: DecimalTerm | null
  upperBoundMm: DecimalTerm | null
}

const MAX_RAW_DECIMAL_DIGITS = 512
const MAX_DECIMAL_EXPONENT = 1024
const MAX_SAFE_PRECIPITATION_TERM: DecimalTerm = [9007199254740991n, 0]
const MAX_STRUCTURED_DECIMAL_DIGITS = `${MAX_SAFE_PRECIPITATION_TERM[0]}`.length + MAX_DECIMAL_EXPONENT
const PRECIPITATION_AGGREGATION_OVERFLOW_LABEL = '강수량 집계 범위 초과'
const PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX = '강수량 집계 상한 범위 초과 · 최소 '
const PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_SUFFIX = 'mm 확인'
const API_PRECIPITATION_MEASUREMENT_KEYS = [
  'is_missing',
  'label',
  'lower_bound_mm',
  'qualifier',
  'upper_bound_mm',
  'value_mm',
] as const
const RAIN_MEASUREMENT_KEYS = [
  'isMissing',
  'label',
  'lowerBoundMm',
  'qualifier',
  'upperBoundMm',
  'valueMm',
] as const

interface WeatherSignalSlot {
  key: string
  at: number
  temp: number | null
  rain: number | null
  rainMeasurement: RainMeasurement
  humidity: number | null
  wind: number | null
  pty?: string | null
  pop: number | null
  lgt: number | null // 기상청 초단기예보 LGT(낙뢰, kA) — hourly 슬롯에만 존재
  source: 'hourly' | 'daily'
}

export interface WeatherAdvisorySummary {
  rain24: number | null
  rain24Measurement: RainMeasurement
  windMin: number | null
  windMax: number | null
  minTemp: number | null
  maxTemp: number | null
  avgHumidity: number | null
  wetSignalCount: number
  precipitationTypeSignalCount: number
  popMax: number | null
  lightningSlotCount: number
  slots: WeatherSignalSlot[]
}

export const WEATHER_ADVISORY_RULE_VERSION = 'ORFA-WX-RULES-2026-11-18-v6'

export const PREFERRED_SPRAY_WIND_MIN_MS = 1.3 // 3 mph
// 상한은 국내 기준(국립농업과학원 무인항공살포 매뉴얼: 지상 1.5m 풍속 3m/s 이하)을 따른다 — 2026-11 형님 결정.
// 예전 값 3.6m/s(8mph)는 미국 Pesticide Environmental Stewardship 권장 상한.
export const PREFERRED_SPRAY_WIND_MAX_MS = 3.0
export const SPRAY_RAIN_RISK_MM = 0.5
export const IRRIGATION_RAIN_DEFER_MM = 5
export const IRRIGATION_RAIN_LOW_MM = 2
export const HUMID_DISEASE_WATCH = 75
export const HUMID_DISEASE_RISK = 85

export const WEATHER_ADVISORY_SOURCES: WeatherAdvisorySource[] = [
  {
    id: 'NAAS_SPRAY_MANUAL',
    label: '작물 병해충 방제용 무인항공살포기의 안전사용 매뉴얼(2018)',
    organization: '농림축산식품부·농촌진흥청 국립농업과학원',
    url: 'https://www.mafra.go.kr/sites/PLS/download/%EB%93%9C%EB%A1%A0.pdf',
    summary: '바람이 강할수록 농약이 멀리 날리고 풍향이 풍속 못지않게 중요하다고 설명한다. 살포는 지상 1.5m 풍속 3m/s 이하에서 일출~오전에 하고, 비·안개·벼락이 예상되면 하지 않도록 정한다(무인항공 방제 기준).',
  },
  {
    id: 'PSIS_SAFE_USE',
    label: '농약안전정보시스템: 안전한 농약사용 요령',
    organization: '농촌진흥청 농약안전정보시스템',
    url: 'https://psis.rda.go.kr/psis/cont/contentMain.ps?menuId=PS00272',
    summary: '희석한 농약은 바람을 등지고 뿌리고, 여름에는 하루 중 시원한 시간에 살포하며, 농약 포장지(라벨)의 사용법을 지키도록 안내한다.',
  },
  {
    id: 'RDA_ANTHRACNOSE_RAIN',
    label: '농촌진흥청: 과수 탄저병, 선제적 방제 필수…비 온 뒤 예찰·추가 방제(2025-07-03)',
    organization: '농촌진흥청',
    url: 'https://www.rda.go.kr/board/board.do?boardId=farmprmninfo&dataNo=100000803545&mode=view&prgId=day_farmprmninfoEntry',
    summary: '연일 비가 내려 고온다습해지면 탄저병이 쉽게 발생하므로 비가 오기 전에 예방 방제를 하고, 비가 그친 뒤에는 예찰해 병든 과실을 없애고 한 번 더 방제하도록 안내한다.',
  },
  {
    id: 'RDA_PEPPER_SOIL_WATER',
    label: '농촌진흥청: 고추 ‘목마름’ 신호 전에 수치로 물 준다…토양 수분 -20kPa일 때 수량 가장 많아(2026-08-20)',
    organization: '농촌진흥청 국립원예특작과학원',
    url: 'https://www.rda.go.kr/board/board.do?boardId=farmprmninfo&dataNo=100000812564&mode=view&prgId=day_farmprmninfoEntry',
    summary: '뿌리층(10~15cm) 토양 수분 장력이 -20kPa에 이르면 물을 주는 기준을 제시한다 — 관수 시점은 강수 예보만이 아니라 실제 토양 수분으로 정한다.',
  },
  {
    id: 'PES_WIND',
    foreign: true,
    label: 'Pesticide Environmental Stewardship: Evaluate the Weather',
    organization: 'Pesticide Environmental Stewardship Program',
    url: 'https://pesticidestewardship.org/pesticide-drift/evaluate-the-weather/',
    summary: '약제 라벨 지시가 없을 때 풍속은 최소 3mph, 최대 8mph 범위를 권장하며 8mph 초과는 비산 위험을 크게 높인다고 설명한다.',
  },
  {
    id: 'NPIC_LABEL',
    foreign: true,
    label: 'NPIC Pesticide Drift',
    organization: 'National Pesticide Information Center / Oregon State University',
    url: 'https://npic.orst.edu/reg/drift.html',
    summary: '농약 라벨 확인이 가장 중요한 안전 조치이며, 라벨에는 풍속·입자크기·살포 높이·완충구역 등 비산 제한 조건이 포함될 수 있다고 설명한다.',
  },
  {
    id: 'MSU_RAINFAST',
    foreign: true,
    label: 'Michigan State University Extension: Rainfast characteristics of insecticides on fruit',
    organization: 'Michigan State University Extension',
    url: 'https://www.canr.msu.edu/news/rainfast_characteristics_of_insecticides_on_fruit',
    summary: '강수는 약제 성능에 영향을 주며, 대부분 살충제는 약제가 식물체에 자리잡기까지 2~6시간의 건조 시간이 필요하다고 설명한다.',
  },
  {
    id: 'FAO56_ET',
    foreign: true,
    label: 'FAO Irrigation and drainage paper 56',
    organization: 'FAO',
    url: 'https://www.fao.org/4/x0490e/x0490e04.htm',
    summary: '작물 증발산은 일사·기온·습도·풍속, 작물 특성, 토양수분과 관리 조건의 영향을 받으므로 관수 판단은 강수 예보만으로 확정할 수 없다고 본다.',
  },
  {
    id: 'RDA_COLD',
    label: '농촌진흥청: 이번 주말 이후 기온 ‘뚝’ 농작물 저온 피해 없도록 사전 관리 철저',
    organization: '농촌진흥청',
    url: 'https://www.rda.go.kr/board/board.do?prgId=day_farmprmninfoEntry&mode=updateCnt&searchOrgDeptKey=org&dataNo=100000801572',
    summary: '기온이 영하로 내려가기 전 부직포·비닐을 덮고, 정식은 기온이 평년 수준으로 회복된 뒤 시작하도록 안내한다.',
  },
  {
    id: 'RDA_HEAT',
    label: '농업인안전365: 온열질환(폭염)',
    organization: '농촌진흥청 농업인안전365',
    url: 'https://farmer.rda.go.kr/portal/menu3/heatWaveIntro.do?menuId=PS03429&m_id=9000_46',
    summary: '농업인은 폭염에 취약하며 체감온도 31℃ 이상부터 휴식, 33℃ 이상에서는 매 2시간마다 20분 이상 휴식을 권고한다.',
  },
  {
    id: 'KMA_WARNING',
    label: '기상청 기상특보 발표기준',
    organization: '기상청',
    url: 'https://www.weather.go.kr/w/forecast/guide/standard.do',
    summary: '폭염주의보는 일 최고 체감온도 33℃ 이상, 폭염경보는 35℃ 이상이 2일 이상 지속될 것으로 예상될 때를 기준으로 한다.',
  },
  {
    id: 'UCANR_WETNESS',
    foreign: true,
    label: 'University of California Agriculture and Natural Resources: Leaf and Flower Wetness Promotes Disease',
    organization: 'University of California Agriculture and Natural Resources',
    url: 'https://ucanr.edu/blog/nursery-and-flower-grower/article/leaf-and-flower-wetness-promotes-disease',
    summary: '대다수 곰팡이·세균성 병원체는 감염 전 식물 표면의 자유수 또는 높은 상대습도를 필요로 하며, 잎 젖음 기간이 길수록 병 발생 위험이 커진다고 설명한다.',
  },
  {
    id: 'KMA_LGT',
    label: '기상청 단기예보 조회서비스: 초단기예보 낙뢰(LGT)',
    organization: '기상청',
    url: 'https://www.data.go.kr/data/15084084/openapi.do',
    summary: '초단기예보 LGT는 낙뢰 예측값(kA·킬로암페어)이며 0이면 낙뢰 없음을 뜻한다. 낙뢰가 예보되면 야외 작업 중단과 실내 대피가 필요하다.',
  },
  {
    id: 'KMA_WARNING_LIVE',
    label: '기상청 기상특보 조회서비스(WthrWrnInfoService)',
    organization: '기상청',
    url: 'https://www.data.go.kr/data/15000415/openapi.do',
    summary: '현재 발효 중인 기상특보(주의보·경보) 현황을 제공하는 공공데이터 API로, ORFA는 전국 특보현황을 10분 캐시로 조회해 지역 매칭 결과를 작업판단에 반영한다.',
  },
  {
    id: 'UMN_DSS',
    foreign: true,
    label: 'University of Minnesota Extension: How Do Disease Management Decision Support Systems Work?',
    organization: 'University of Minnesota Extension',
    url: 'https://blog-crop-news.extension.umn.edu/2025/06/how-do-disease-management-decision.html',
    summary: '병해 의사결정지원시스템은 잎 표면의 자유수가 지속되는 시간을 핵심 입력값으로 사용한다고 설명한다.',
  },
  {
    id: 'KIM_2006_LWD',
    foreign: true,
    label: 'Kim et al. (2006), Plant Disease, DOI 10.1094/pd-90-0650',
    organization: 'Plant Disease',
    url: 'https://doi.org/10.1094/PD-90-0650',
    summary: 'Forecasting Site-Specific Leaf Wetness Duration for Input to Disease-Warning Systems. 잎 젖음 지속시간과 기온을 병해 경보 시스템 입력으로 사용하는 연구다.',
  },
]

export const WEATHER_ADVISORY_RULE_NOTES: WeatherAdvisoryRuleNote[] = [
  {
    title: '방제 적합도',
    summary: `앞으로 24시간 안에 비 예보(합계 0.5mm 초과 또는 강수확률 60% 이상)가 있으면 약제 유실과 효과 저하 가능성을 우선 경고합니다. 풍속은 라벨 지시가 최우선이며, ${PREFERRED_SPRAY_WIND_MAX_MS}m/s를 넘으면 피하기로 봅니다(국내 방제 매뉴얼 기준 3m/s 이하 — 일출~오전 살포 권장). 시간표에서는 뿌린 뒤 6시간 안에 비 예보가 있는 시간도 ‘가능’이 아니라 ‘조건 확인’으로 둡니다(약제가 자리잡는 데 대개 2~6시간 — 약제 라벨이 우선). 비·센 바람 시간이 시간표에 보이고 기준을 모두 맞는 시간이 아직 남아 있으면 경고는 그대로 두고 ‘가능 시간만’으로 적어 그 시간에만 하도록 안내합니다. 너무 잔잔한 ${PREFERRED_SPRAY_WIND_MIN_MS}m/s 미만은 약액이 떠 있기 쉬워 조건 확인으로 봅니다.`,
    sourceIds: ['NAAS_SPRAY_MANUAL', 'PSIS_SAFE_USE', 'PES_WIND', 'NPIC_LABEL', 'MSU_RAINFAST'],
  },
  {
    title: '관수 필요도',
    summary: '강수 예보가 충분하면 관수를 보류하고, 비가 적고 고온·건조하면 토양수분 현장 확인을 권고합니다. 정확한 관수량은 ET·작물계수·토양수분 자료가 필요합니다.',
    sourceIds: ['RDA_PEPPER_SOIL_WATER', 'FAO56_ET', 'RDA_HEAT'],
  },
  {
    title: '냉해·고온 위험',
    summary: '저온은 영하권 예보와 5℃ 이하 예보를 구분하고, 고온은 30℃ 이상 주의·33℃ 이상 폭염 기준 근접·35℃ 이상 경보 수준으로 단계화합니다.',
    sourceIds: ['RDA_COLD', 'RDA_HEAT', 'KMA_WARNING'],
  },
  {
    title: '병해 위험',
    summary: '강수·높은 상대습도·잎 젖음 신호를 병해 예찰 강화 신호로 사용합니다. 병원체와 작물별 모델이 아니므로 실제 병반 확인과 작물별 예찰이 필요합니다.',
    sourceIds: ['RDA_ANTHRACNOSE_RAIN', 'UCANR_WETNESS', 'UMN_DSS', 'KIM_2006_LWD'],
  },
  {
    title: '낙뢰 위험',
    summary: '기상청 초단기예보 LGT(낙뢰, kA)가 0을 넘는 시간대가 1개라도 있으면 노지 작업 중단·대피를 권고하는 위험 카드를 띄웁니다.',
    sourceIds: ['KMA_LGT'],
  },
  {
    title: '기상특보 반영',
    summary: '조회 지역에 폭염·호우·강풍·태풍·한파·대설 특보가 발효 중이면 해당 작업 카드를 위험 단계로 올리고 특보명을 근거로 표기합니다. 경보는 주의보보다 강한 단계입니다.',
    sourceIds: ['KMA_WARNING_LIVE', 'KMA_WARNING'],
  },
]

export function parseWeatherNumber(value?: string | number | null): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (!value) return null
  const matched = value.match(/-?\d+(\.\d+)?/)
  if (!matched) return null
  const parsed = Number(matched[0])
  return Number.isFinite(parsed) ? parsed : null
}

function makeRainMeasurement(
  label: string,
  valueMm: number | null,
  lowerBoundMm: number | null,
  upperBoundMm: number | null,
  qualifier: PrecipitationQualifier,
  isMissing: boolean,
): RainMeasurement {
  return { label, valueMm, lowerBoundMm, upperBoundMm, qualifier, isMissing }
}

function precipitationAggregationOverflow(): RainMeasurement {
  return makeRainMeasurement(
    PRECIPITATION_AGGREGATION_OVERFLOW_LABEL,
    null,
    null,
    null,
    'missing',
    true,
  )
}

function precipitationAggregationUpperOverflow(lowerTerm: DecimalTerm): RainMeasurement {
  return makeRainMeasurement(
    `${PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX}${decimalTermToText(lowerTerm)}${PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_SUFFIX}`,
    null,
    null,
    null,
    'missing',
    true,
  )
}

function hasExactKeys(value: object, expected: readonly string[]) {
  const actual = Object.keys(value).sort()
  return actual.length === expected.length
    && actual.every((key, index) => key === expected[index])
}

function isPrecipitationAggregationOverflow(measurement: RainMeasurement): boolean {
  return hasExactKeys(measurement, RAIN_MEASUREMENT_KEYS)
    && measurement.label === PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
    && measurement.qualifier === 'missing'
    && measurement.isMissing
    && measurement.valueMm == null
    && measurement.lowerBoundMm == null
    && measurement.upperBoundMm == null
}

function precipitationUpperOverflowLowerTerm(measurement: RainMeasurement): DecimalTerm | null {
  if (
    !hasExactKeys(measurement, RAIN_MEASUREMENT_KEYS)
    || measurement.qualifier !== 'missing'
    || !measurement.isMissing
    || measurement.valueMm != null
    || measurement.lowerBoundMm != null
    || measurement.upperBoundMm != null
  ) return null
  const pattern = new RegExp(
    `^${PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX}(\\d+(?:\\.\\d+)?)${PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_SUFFIX}$`,
  )
  const matched = measurement.label.match(pattern)
  if (!matched) return null
  const term = decimalTermFromText(matched[1], MAX_STRUCTURED_DECIMAL_DIGITS)
  return term != null && decimalTermToNumber(term) != null ? term : null
}

function isPrecipitationAggregationUpperOverflow(measurement: RainMeasurement): boolean {
  return precipitationUpperOverflowLowerTerm(measurement) != null
}

function normalizeDecimalTerm(coefficient: bigint, exponent: number): DecimalTerm {
  if (coefficient === 0n) return [0n, 0]
  while (coefficient % 10n === 0n) {
    coefficient /= 10n
    exponent += 1
  }
  return [coefficient, exponent]
}

function decimalTerm(value: number | null): DecimalTerm | null {
  if (value == null || !Number.isFinite(value) || value < 0) return null
  return decimalTermFromText(`${value}`)
}

function decimalTermFromText(text: string, maxDigits = MAX_RAW_DECIMAL_DIGITS): DecimalTerm | null {
  const matched = text.trim().toLowerCase().match(/^(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/)
  if (!matched) return null
  const fraction = matched[2] ?? ''
  if (matched[1].length + fraction.length > maxDigits) return null
  const exponentText = matched[3]
  if (exponentText != null && exponentText.replace(/^[+-]/, '').length > 4) return null
  const exponent = Number(exponentText ?? 0) - fraction.length
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > MAX_DECIMAL_EXPONENT) return null
  return normalizeDecimalTerm(
    BigInt(`${matched[1]}${fraction}`),
    exponent,
  )
}

function decimalTermToNumber(term: DecimalTerm): number | null {
  if (compareDecimalTerms(term, MAX_SAFE_PRECIPITATION_TERM) > 0) return null
  const value = Number(`${term[0]}e${term[1]}`)
  if (
    !Number.isFinite(value)
    || value < 0
    || value > Number.MAX_SAFE_INTEGER
    || (term[0] !== 0n && value === 0)
  ) return null
  return value
}

function decimalTermToText(term: DecimalTerm): string {
  const [coefficient, exponent] = normalizeDecimalTerm(...term)
  if (coefficient === 0n) return '0'
  const digits = `${coefficient}`
  const decimalIndex = digits.length + exponent
  if (decimalIndex <= 0) return `0.${'0'.repeat(-decimalIndex)}${digits}`
  if (decimalIndex >= digits.length) return `${digits}${'0'.repeat(decimalIndex - digits.length)}`
  return `${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`
}

function decimalTermTextDigitCount(term: DecimalTerm): number {
  return decimalTermToText(term).replace('.', '').length
}

function compareDecimalTerms(left: DecimalTerm, right: DecimalTerm): number {
  const minimumExponent = Math.min(left[1], right[1])
  const leftCoefficient = left[0] * (10n ** BigInt(left[1] - minimumExponent))
  const rightCoefficient = right[0] * (10n ** BigInt(right[1] - minimumExponent))
  return leftCoefficient < rightCoefficient ? -1 : leftCoefficient > rightCoefficient ? 1 : 0
}

function sumDecimalTerms(terms: DecimalTerm[]): readonly [number, DecimalTerm] | null {
  if (!terms.length) return null
  const minimumExponent = Math.min(...terms.map(([, exponent]) => exponent))
  const coefficient = terms.reduce(
    (sum, [value, exponent]) => sum + value * (10n ** BigInt(exponent - minimumExponent)),
    0n,
  )
  const totalTerm = normalizeDecimalTerm(coefficient, minimumExponent)
  if (decimalTermTextDigitCount(totalTerm) > MAX_STRUCTURED_DECIMAL_DIGITS) return null
  const total = decimalTermToNumber(totalTerm)
  return total == null ? null : [total, totalTerm]
}

function measurementDecimalTerm(
  measurement: RainMeasurement,
  field: keyof RainDecimalTerms,
): DecimalTerm | null {
  const value = measurement[field]
  if (value == null) return null
  const labelTerms = labelDecimalTerms(
    measurement.label,
    measurement.qualifier,
    measurement.isMissing,
    finiteMillimeters(measurement.valueMm),
    finiteMillimeters(measurement.lowerBoundMm),
    finiteMillimeters(measurement.upperBoundMm),
  )
  const labelTerm = labelTerms[field]
  if (labelTerm != null && decimalTermToNumber(labelTerm) === value) return labelTerm
  return decimalTerm(value)
}

function termMatchingValue(text: string, value: number | null): DecimalTerm | null {
  if (value == null) return null
  const term = decimalTermFromText(text, MAX_STRUCTURED_DECIMAL_DIGITS)
  return term != null && decimalTermToNumber(term) === value ? term : null
}

function labelDecimalTerms(
  label: string,
  qualifier: PrecipitationQualifier,
  isMissing: boolean,
  exact: number | null,
  lower: number | null,
  upper: number | null,
): Partial<RainDecimalTerms> {
  const terms: Partial<RainDecimalTerms> = {}
  const compact = label.replace(/\s+/g, '')
  const number = '(\\d+(?:\\.\\d+)?)'

  if (isMissing) {
    const matched = compact.match(new RegExp(`^최소${number}(?:mm|㎜)?확인·일부자료없음$`, 'i'))
    if (matched) terms.lowerBoundMm = termMatchingValue(matched[1], lower)
    return terms
  }
  if (qualifier === 'none' || qualifier === 'exact') {
    const term = compact === '강수없음' && exact === 0 && lower === 0 && upper === 0
      ? [0n, 0] as const
      : (() => {
          const matched = compact.match(new RegExp(`^${number}(?:mm|㎜)?$`, 'i'))
          return matched ? termMatchingValue(matched[1], exact) : null
        })()
    if (term != null && decimalTermToNumber(term) === lower && lower === upper) {
      terms.valueMm = term
      terms.lowerBoundMm = term
      terms.upperBoundMm = term
    }
    return terms
  }
  if (qualifier === 'less_than') {
    const matched = compact.match(new RegExp(`^${number}(?:mm|㎜)?미만$`, 'i'))
    const term = matched ? termMatchingValue(matched[1], upper) : null
    if (lower === 0 && term != null) {
      terms.lowerBoundMm = [0n, 0]
      terms.upperBoundMm = term
    }
    return terms
  }
  if (qualifier === 'range') {
    const matched = compact.match(new RegExp(`^${number}[~～-]${number}(?:mm|㎜)?$`, 'i'))
    if (matched) {
      const lowerTerm = termMatchingValue(matched[1], lower)
      const upperTerm = termMatchingValue(matched[2], upper)
      if (lowerTerm != null && upperTerm != null && compareDecimalTerms(lowerTerm, upperTerm) <= 0) {
        terms.lowerBoundMm = lowerTerm
        terms.upperBoundMm = upperTerm
      }
    }
    return terms
  }
  if (qualifier === 'at_least') {
    const matched = compact.match(new RegExp(`^${number}(?:mm|㎜)?이상$`, 'i'))
    if (matched) terms.lowerBoundMm = termMatchingValue(matched[1], lower)
  }
  return terms
}

function compareMeasurementFieldToNumber(
  measurement: RainMeasurement,
  field: keyof RainDecimalTerms,
  threshold: number,
): number | null {
  if (measurement[field] == null) return null
  const term = measurementDecimalTerm(measurement, field)
  const thresholdTerm = decimalTerm(threshold)
  if (term != null && thresholdTerm != null) return compareDecimalTerms(term, thresholdTerm)
  const value = measurement[field]
  return value == null ? null : value < threshold ? -1 : value > threshold ? 1 : 0
}

function sumMeasurementField(
  measurements: RainMeasurement[],
  field: keyof RainDecimalTerms,
): readonly [number, DecimalTerm] | null {
  const terms = measurements.map((measurement) => measurementDecimalTerm(measurement, field))
  if (terms.some((term) => term == null)) return null
  return sumDecimalTerms(terms.filter((term): term is DecimalTerm => term != null))
}

function finiteMillimeters(value: unknown): number | null {
  return typeof value === 'number'
    && Number.isFinite(value)
    && value >= 0
    && value <= Number.MAX_SAFE_INTEGER
    ? value
    : null
}

function sanitizeRainMeasurement(value: RainMeasurement): RainMeasurement {
  let label = typeof value.label === 'string' ? value.label : ''
  const looksLikeOverflow = label === PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
    && value.qualifier === 'missing'
    && value.isMissing
    && value.valueMm == null
    && value.lowerBoundMm == null
    && value.upperBoundMm == null
  if (looksLikeOverflow) {
    return hasExactKeys(value, RAIN_MEASUREMENT_KEYS)
      ? precipitationAggregationOverflow()
      : makeRainMeasurement('자료 없음', null, null, null, 'missing', true)
  }
  const upperOverflowTerm = precipitationUpperOverflowLowerTerm(value)
  if (upperOverflowTerm != null) return precipitationAggregationUpperOverflow(upperOverflowTerm)
  if (
    label === PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
    || label.startsWith(PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX)
  ) label = '자료 없음'
  if (typeof value.isMissing !== 'boolean') {
    return makeRainMeasurement(label, null, null, null, 'invalid', true)
  }
  const exact = finiteMillimeters(value.valueMm)
  const lower = finiteMillimeters(value.lowerBoundMm)
  const upper = finiteMillimeters(value.upperBoundMm)
  const labelTerms = labelDecimalTerms(label, value.qualifier, value.isMissing, exact, lower, upper)
  let rangeLabelOrder: number | null = null
  if (value.qualifier === 'range' && lower != null && upper != null) {
    const number = '(\\d+(?:\\.\\d+)?)'
    const matched = label.replace(/\s+/g, '').match(new RegExp(`^${number}[~～-]${number}(?:mm|㎜)?$`, 'i'))
    if (matched) {
      const lowerTerm = termMatchingValue(matched[1], lower)
      const upperTerm = termMatchingValue(matched[2], upper)
      if (lowerTerm != null && upperTerm != null) rangeLabelOrder = compareDecimalTerms(lowerTerm, upperTerm)
    }
  }

  if (value.isMissing === true) {
    return makeRainMeasurement(label, null, lower, null, 'missing', true)
  }
  if (value.qualifier === 'invalid') {
    return makeRainMeasurement(label, null, null, null, 'invalid', true)
  }
  if (
    value.qualifier === 'none'
    && exact === 0
    && lower === 0
    && upper === 0
    && labelTerms.valueMm != null
  ) {
    return makeRainMeasurement(label, 0, 0, 0, 'none', false)
  }
  if (
    value.qualifier === 'exact'
    && exact != null
    && lower === exact
    && upper === exact
    && labelTerms.valueMm != null
    && labelTerms.lowerBoundMm != null
    && labelTerms.upperBoundMm != null
  ) {
    return makeRainMeasurement(label, exact, lower, upper, 'exact', false)
  }
  if (
    value.qualifier === 'less_than'
    && exact == null
    && lower === 0
    && upper != null
    && upper > 0
    && labelTerms.lowerBoundMm != null
    && labelTerms.upperBoundMm != null
  ) {
    return makeRainMeasurement(label, null, 0, upper, 'less_than', false)
  }
  if (
    value.qualifier === 'range'
    && exact == null
    && lower != null
    && upper != null
    && lower <= upper
    && rangeLabelOrder !== 1
    && labelTerms.lowerBoundMm != null
    && labelTerms.upperBoundMm != null
  ) {
    return makeRainMeasurement(label, null, lower, upper, 'range', false)
  }
  if (
    value.qualifier === 'at_least'
    && exact == null
    && lower != null
    && upper == null
    && labelTerms.lowerBoundMm != null
  ) {
    return makeRainMeasurement(label, null, lower, null, 'at_least', false)
  }
  return makeRainMeasurement(label, null, null, null, 'invalid', true)
}

function fromApiMeasurement(value: PrecipitationMeasurement): RainMeasurement {
  const looksLikeOverflow = value.label === PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
    && value.qualifier === 'missing'
    && value.is_missing === true
    && value.value_mm == null
    && value.lower_bound_mm == null
    && value.upper_bound_mm == null
  if (looksLikeOverflow) {
    return hasExactKeys(value, API_PRECIPITATION_MEASUREMENT_KEYS)
      ? precipitationAggregationOverflow()
      : makeRainMeasurement('자료 없음', null, null, null, 'missing', true)
  }
  const apiUpperOverflowCandidate = makeRainMeasurement(
    typeof value.label === 'string' ? value.label : '',
    value.value_mm,
    value.lower_bound_mm,
    value.upper_bound_mm,
    value.qualifier,
    value.is_missing,
  )
  const exactApiKeys = hasExactKeys(value, API_PRECIPITATION_MEASUREMENT_KEYS)
  if (exactApiKeys) {
    const upperOverflowTerm = precipitationUpperOverflowLowerTerm(apiUpperOverflowCandidate)
    if (upperOverflowTerm != null) return precipitationAggregationUpperOverflow(upperOverflowTerm)
  }
  const apiLabel = typeof value.label === 'string' ? value.label : ''
  const sanitizedApiLabel = !exactApiKeys
    && (
      apiLabel === PRECIPITATION_AGGREGATION_OVERFLOW_LABEL
      || apiLabel.startsWith(PRECIPITATION_AGGREGATION_UPPER_OVERFLOW_PREFIX)
    )
    ? '자료 없음'
    : apiLabel
  return sanitizeRainMeasurement({
    label: sanitizedApiLabel,
    valueMm: value.value_mm,
    lowerBoundMm: value.lower_bound_mm,
    upperBoundMm: value.upper_bound_mm,
    qualifier: value.qualifier,
    isMissing: value.is_missing,
  })
}

export function parseRainMeasurement(
  value?: string | number | PrecipitationMeasurement | null,
): RainMeasurement {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0 || value > Number.MAX_SAFE_INTEGER) {
      const invalidLabel = Number.isFinite(value) && value >= 0
        ? `${formatMillimeters(value)}mm`
        : String(value)
      return makeRainMeasurement(invalidLabel, null, null, null, 'invalid', true)
    }
    const numeric = Object.is(value, -0) ? 0 : value
    return makeRainMeasurement(
      `${formatMillimeters(numeric)}mm`,
      numeric,
      numeric,
      numeric,
      numeric === 0 ? 'none' : 'exact',
      false,
    )
  }
  if (typeof value === 'object' && value !== null) {
    return fromApiMeasurement(value as PrecipitationMeasurement)
  }

  const label = value == null ? '' : String(value).trim()
  const compact = label.replace(/\s+/g, '')
  if (compact === '강수없음') {
    return makeRainMeasurement(label || '강수없음', 0, 0, 0, 'none', false)
  }
  if (['0', '0mm', '0.0', '0.0mm'].includes(compact)) {
    return makeRainMeasurement(label, 0, 0, 0, 'none', false)
  }
  if (['', '-', '자료없음', '관측없음', '미제공'].includes(compact)) {
    return makeRainMeasurement(label, null, null, null, 'missing', true)
  }

  const number = '-?\\d+(?:\\.\\d+)?'
  const lessThan = compact.match(new RegExp(`^(${number})(?:mm|㎜)?미만$`, 'i'))
  if (lessThan) {
    const upper = Number(lessThan[1])
    const upperTerm = decimalTermFromText(lessThan[1])
    if (Number.isFinite(upper) && upper > 0 && upperTerm != null && decimalTermToNumber(upperTerm) === upper) {
      return makeRainMeasurement(label, null, 0, upper, 'less_than', false)
    }
  }
  const ranged = compact.match(new RegExp(`^(${number})[~～-](${number})(?:mm|㎜)?$`, 'i'))
  if (ranged) {
    const lower = Number(ranged[1])
    const upper = Number(ranged[2])
    const lowerTerm = decimalTermFromText(ranged[1])
    const upperTerm = decimalTermFromText(ranged[2])
    if (
      Number.isFinite(lower)
      && Number.isFinite(upper)
      && lower >= 0
      && upper >= 0
      && lower <= upper
      && lowerTerm != null
      && upperTerm != null
      && compareDecimalTerms(lowerTerm, upperTerm) <= 0
      && decimalTermToNumber(lowerTerm) === lower
      && decimalTermToNumber(upperTerm) === upper
    ) {
      return makeRainMeasurement(label, null, lower, upper, 'range', false)
    }
  }
  const atLeast = compact.match(new RegExp(`^(${number})(?:mm|㎜)?이상$`, 'i'))
  if (atLeast) {
    const lower = Number(atLeast[1])
    const lowerTerm = decimalTermFromText(atLeast[1])
    if (Number.isFinite(lower) && lower >= 0 && lowerTerm != null && decimalTermToNumber(lowerTerm) === lower) {
      return makeRainMeasurement(label, null, lower, null, 'at_least', false)
    }
  }
  const exact = compact.match(new RegExp(`^(${number})(?:mm|㎜)?$`, 'i'))
  if (exact) {
    const parsed = Number(exact[1])
    const term = decimalTermFromText(exact[1])
    if (Number.isFinite(parsed) && parsed >= 0 && term != null && decimalTermToNumber(term) === parsed) {
      return makeRainMeasurement(label, parsed, parsed, parsed, 'exact', false)
    }
  }
  return makeRainMeasurement(label, null, null, null, 'invalid', true)
}

function normalizeMillimeters(value: number) {
  return value
}

function expandScientificNotation(value: number) {
  const normalized = normalizeMillimeters(value)
  const text = `${normalized}`
  if (!/[eE]/.test(text)) return text

  const [coefficient, exponentText] = text.toLowerCase().split('e')
  const exponent = Number(exponentText)
  const negative = coefficient.startsWith('-')
  const unsigned = negative ? coefficient.slice(1) : coefficient
  const dotIndex = unsigned.indexOf('.')
  const integerDigits = dotIndex === -1 ? unsigned.length : dotIndex
  const digits = unsigned.replace('.', '')
  const decimalIndex = integerDigits + exponent
  const sign = negative ? '-' : ''

  if (decimalIndex <= 0) return `${sign}0.${'0'.repeat(-decimalIndex)}${digits}`
  if (decimalIndex >= digits.length) return `${sign}${digits}${'0'.repeat(decimalIndex - digits.length)}`
  return `${sign}${digits.slice(0, decimalIndex)}.${digits.slice(decimalIndex)}`
}

function formatMillimeters(value: number) {
  return expandScientificNotation(value)
}

function formatPreciseMillimeters(value: number) {
  return formatMillimeters(value)
}

export function formatPrecipitation(measurement: RainMeasurement): string {
  const normalized = sanitizeRainMeasurement(measurement)
  if (normalized.isMissing) {
    if (normalized.lowerBoundMm != null && normalized.lowerBoundMm > 0) {
      const lowerTerm = measurementDecimalTerm(normalized, 'lowerBoundMm')
      const lowerText = lowerTerm == null ? formatPreciseMillimeters(normalized.lowerBoundMm) : decimalTermToText(lowerTerm)
      return `최소 ${lowerText}mm 확인 · 일부 자료 없음`
    }
    return normalized.lowerBoundMm != null ? '일부 자료 없음' : '자료 없음'
  }
  if (normalized.valueMm != null) {
    const term = measurementDecimalTerm(normalized, 'valueMm')
    return `${term == null ? formatMillimeters(normalized.valueMm) : decimalTermToText(term)}mm`
  }
  if (normalized.qualifier === 'less_than' && normalized.upperBoundMm != null) {
    const term = measurementDecimalTerm(normalized, 'upperBoundMm')
    return `${term == null ? formatMillimeters(normalized.upperBoundMm) : decimalTermToText(term)}mm 미만`
  }
  if (normalized.qualifier === 'range' && normalized.lowerBoundMm != null && normalized.upperBoundMm != null) {
    const lowerTerm = measurementDecimalTerm(normalized, 'lowerBoundMm')
    const upperTerm = measurementDecimalTerm(normalized, 'upperBoundMm')
    const lowerText = lowerTerm == null ? formatMillimeters(normalized.lowerBoundMm) : decimalTermToText(lowerTerm)
    const upperText = upperTerm == null ? formatMillimeters(normalized.upperBoundMm) : decimalTermToText(upperTerm)
    return `${lowerText}~${upperText}mm`
  }
  if (normalized.qualifier === 'at_least' && normalized.lowerBoundMm != null) {
    const term = measurementDecimalTerm(normalized, 'lowerBoundMm')
    return `${term == null ? formatMillimeters(normalized.lowerBoundMm) : decimalTermToText(term)}mm 이상`
  }
  return normalized.label || '자료 없음'
}

function hasPossibleRainAmount(measurement: RainMeasurement): boolean {
  if ((measurement.lowerBoundMm ?? 0) > 0) return true
  if (measurement.isMissing) return false
  if (measurement.valueMm != null) return measurement.valueMm > 0
  if (measurement.upperBoundMm != null) return measurement.upperBoundMm > 0
  return measurement.lowerBoundMm != null
}

export function aggregateRainMeasurements(measurements: RainMeasurement[]): RainMeasurement {
  if (!measurements.length) {
    return makeRainMeasurement('자료 없음', null, null, null, 'missing', true)
  }
  const normalized = measurements.map(sanitizeRainMeasurement)
  if (normalized.some(isPrecipitationAggregationOverflow)) {
    return precipitationAggregationOverflow()
  }

  const upperOverflowTerms = normalized
    .map(precipitationUpperOverflowLowerTerm)
    .filter((term): term is DecimalTerm => term != null)
  const ordinary = normalized.filter((item) => !isPrecipitationAggregationUpperOverflow(item))

  const valueItems = ordinary.filter((item) => item.valueMm != null)
  const knownValueResult = valueItems.length ? sumMeasurementField(valueItems, 'valueMm') : null
  if (valueItems.length && knownValueResult == null) return precipitationAggregationOverflow()

  const lowerItems = ordinary.filter((item) => item.lowerBoundMm != null)
  const lowerTerms = lowerItems.map((item) => measurementDecimalTerm(item, 'lowerBoundMm'))
  if (lowerTerms.some((term) => term == null)) return precipitationAggregationOverflow()
  const allLowerTerms = [
    ...upperOverflowTerms,
    ...lowerTerms.filter((term): term is DecimalTerm => term != null),
  ]
  const knownLowerResult = allLowerTerms.length ? sumDecimalTerms(allLowerTerms) : null
  if (allLowerTerms.length && knownLowerResult == null) return precipitationAggregationOverflow()

  const upperItems = ordinary.filter((item) => item.upperBoundMm != null)
  const knownUpperResult = upperItems.length ? sumMeasurementField(upperItems, 'upperBoundMm') : null
  const localUpperOverflow = upperItems.length > 0 && knownUpperResult == null

  const ordinaryMissing = ordinary.some((item) => item.isMissing)
  if (ordinaryMissing) {
    const knownLower = knownLowerResult?.[0] ?? null
    const label = knownLower == null
      ? '자료 없음'
      : knownLower > 0
        ? `최소 ${decimalTermToText(knownLowerResult![1])}mm 확인 · 일부 자료 없음`
        : '일부 자료 없음'
    return makeRainMeasurement(label, null, knownLower, null, 'missing', true)
  }

  if (knownLowerResult == null) return precipitationAggregationOverflow()
  const [lower, lowerTerm] = knownLowerResult
  const hasUnknownUpper = ordinary.some((item) => item.upperBoundMm == null)
  if (hasUnknownUpper) {
    return makeRainMeasurement(
      `${decimalTermToText(lowerTerm)}mm 이상`,
      null,
      lower,
      null,
      'at_least',
      false,
    )
  }

  if (upperOverflowTerms.length || localUpperOverflow) {
    return precipitationAggregationUpperOverflow(lowerTerm)
  }

  const exactValues = ordinary.map((item) => item.valueMm)
  if (exactValues.length && exactValues.every((value) => value != null)) {
    const totalResult = sumMeasurementField(ordinary, 'valueMm')
    if (totalResult == null) return precipitationAggregationOverflow()
    const [total, totalTerm] = totalResult
    return makeRainMeasurement(
      total === 0 ? '강수없음' : `${decimalTermToText(totalTerm)}mm`,
      total,
      total,
      total,
      total === 0 ? 'none' : 'exact',
      false,
    )
  }

  const upperValues = ordinary.map((item) => item.upperBoundMm)
  const upperResult = sumMeasurementField(ordinary, 'upperBoundMm')
  if (upperValues.length && upperValues.every((value) => value != null) && upperResult == null) {
    return precipitationAggregationUpperOverflow(lowerTerm)
  }
  if (upperResult == null) return precipitationAggregationOverflow()
  const [upper, upperTerm] = upperResult
  const qualifier: PrecipitationQualifier = lower === 0 && ordinary.some((item) => item.qualifier === 'less_than')
    ? 'less_than'
    : 'range'
  const label = qualifier === 'less_than'
    ? `${decimalTermToText(upperTerm)}mm 미만`
    : `${decimalTermToText(lowerTerm)}~${decimalTermToText(upperTerm)}mm`
  return makeRainMeasurement(label, null, lower, upper, qualifier, false)
}

export function formatNumber(value: number | null | undefined, unit = '') {
  if (value == null) return '-'
  const rounded = Math.round(value * 10) / 10
  return `${rounded}${unit}`
}

function average(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  if (!valid.length) return null
  return valid.reduce((sum, value) => sum + value, 0) / valid.length
}

function maxValue(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return valid.length ? Math.max(...valid) : null
}

function minValue(values: Array<number | null | undefined>): number | null {
  const valid = values.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
  return valid.length ? Math.min(...valid) : null
}

export function hasPrecipitationType(value?: string | null) {
  return Boolean(value && value !== '없음')
}

function hasPrecipitationSignal(slot: Pick<WeatherSignalSlot, 'rain' | 'rainMeasurement' | 'pty'>) {
  return (slot.rain ?? slot.rainMeasurement.lowerBoundMm ?? 0) > 0 || hasPrecipitationType(slot.pty)
}

function parseKmaDateTime(date?: string | null, time?: string | null): number | null {
  if (!date || !time || date.length !== 8 || time.length < 4) return null
  const year = Number(date.slice(0, 4))
  const month = Number(date.slice(4, 6)) - 1
  const day = Number(date.slice(6, 8))
  const hour = Number(time.slice(0, 2))
  const minute = Number(time.slice(2, 4))
  const parsed = new Date(year, month, day, hour, minute).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function getReferenceTime(data: WeatherAll) {
  return parseKmaDateTime(data.now?.base_date, data.now?.base_time)
    ?? parseKmaDateTime(data.hourly?.base_date, data.hourly?.base_time)
    ?? parseKmaDateTime(data.daily?.base_date, data.daily?.base_time)
    ?? Date.now()
}

function slotFromHourly(hour: WeatherHourItem): WeatherSignalSlot | null {
  const at = parseKmaDateTime(hour.date, hour.time)
  if (at == null) return null
  const rainMeasurement = parseRainMeasurement(hour.rain1h_measurement ?? hour.rain1h)
  return {
    key: `${hour.date}-${hour.time}`,
    at,
    temp: parseWeatherNumber(hour.temp),
    rain: rainMeasurement.valueMm,
    rainMeasurement,
    humidity: parseWeatherNumber(hour.humidity),
    wind: parseWeatherNumber(hour.wind),
    pty: hour.pty,
    pop: null,
    lgt: parseWeatherNumber(hour.lgt),
    source: 'hourly',
  }
}

function slotFromDaily(date: string, slot: WeatherDayItem['slots'][number]): WeatherSignalSlot | null {
  const at = parseKmaDateTime(date, slot.time)
  if (at == null) return null
  const rainMeasurement = parseRainMeasurement(slot.pcp_measurement ?? slot.pcp_label ?? slot.pcp)
  return {
    key: `${date}-${slot.time}`,
    at,
    temp: parseWeatherNumber(slot.temp),
    rain: rainMeasurement.valueMm,
    rainMeasurement,
    humidity: parseWeatherNumber(slot.reh),
    wind: parseWeatherNumber(slot.wsd),
    pty: slot.pty,
    pop: parseWeatherNumber(slot.pop),
    lgt: null, // 단기예보(getVilageFcst)에는 LGT 카테고리가 없다
    source: 'daily',
  }
}

export function collectNext24WeatherSlots(data: WeatherAll): WeatherSignalSlot[] {
  const referenceTime = getReferenceTime(data)
  const horizonEnd = referenceTime + 24 * 60 * 60 * 1000
  const byKey = new Map<string, WeatherSignalSlot>()

  for (const day of data.daily?.days ?? []) {
    for (const slot of day.slots ?? []) {
      const normalized = slotFromDaily(day.date, slot)
      if (normalized) byKey.set(normalized.key, normalized)
    }
  }

  for (const hour of data.hourly?.items ?? []) {
    const normalized = slotFromHourly(hour)
    if (!normalized) continue
    const dailySlot = byKey.get(normalized.key)
    if (
      normalized.rainMeasurement.isMissing
      && normalized.rainMeasurement.lowerBoundMm == null
      && dailySlot
      && !dailySlot.rainMeasurement.isMissing
    ) {
      const rainMeasurement = aggregateRainMeasurements([
        dailySlot.rainMeasurement,
        normalized.rainMeasurement,
      ])
      byKey.set(normalized.key, {
        ...normalized,
        rain: rainMeasurement.valueMm,
        rainMeasurement,
      })
    } else {
      byKey.set(normalized.key, normalized)
    }
  }

  const futureSlots = Array.from(byKey.values())
    .filter((slot) => slot.at >= referenceTime && slot.at <= horizonEnd)
    .sort((a, b) => a.at - b.at)

  if (futureSlots.length) return futureSlots

  return Array.from(byKey.values())
    .sort((a, b) => a.at - b.at)
    .slice(0, 8)
}

export function summarizeNext24Hours(data: WeatherAll): WeatherAdvisorySummary {
  const slots = collectNext24WeatherSlots(data)
  const today = data.daily?.days?.[0]
  const now = data.now?.data || {}

  const fallbackRainMeasurement = parseRainMeasurement(
    today?.pcp_total_measurement ?? today?.pcp_total_label ?? today?.pcp_total,
  )
  const rain24Measurement = slots.length
    ? aggregateRainMeasurements(slots.map((slot) => slot.rainMeasurement))
    : fallbackRainMeasurement
  const rain24 = rain24Measurement.valueMm
  const windValues = [
    ...slots.map((slot) => slot.wind),
    today?.wsd_max,
    parseWeatherNumber(now.WSD),
  ]
  const tempValues = [
    ...slots.map((slot) => slot.temp),
    parseWeatherNumber(today?.tmn),
    parseWeatherNumber(today?.tmx),
    parseWeatherNumber(now.T1H),
  ]
  const humidityValues = [
    ...slots.map((slot) => slot.humidity),
    today?.reh_avg,
    parseWeatherNumber(now.REH),
  ]
  const popValues = [
    ...slots.map((slot) => slot.pop),
    today?.pop_max,
  ]
  const precipitationTypeSignalCount = slots.filter((slot) => hasPrecipitationType(slot.pty)).length

  return {
    rain24,
    rain24Measurement,
    windMin: minValue(windValues),
    windMax: maxValue(windValues),
    minTemp: minValue(tempValues),
    maxTemp: maxValue(tempValues),
    avgHumidity: average(humidityValues),
    wetSignalCount: slots.filter(hasPrecipitationSignal).length,
    precipitationTypeSignalCount,
    popMax: maxValue(popValues),
    lightningSlotCount: slots.filter((slot) => (slot.lgt ?? 0) > 0).length,
    slots,
  }
}

// ---------- 기상특보(WthrWrnInfoService) 반영 ----------

export type WarningSeverity = 'warning' | 'watch' // 경보 | 주의보

export interface ActiveWarningSummary {
  heat: WarningSeverity | null      // 폭염
  rain: WarningSeverity | null      // 호우
  wind: WarningSeverity | null      // 강풍
  typhoon: WarningSeverity | null   // 태풍 (강풍+호우 판단에 모두 반영)
  cold: WarningSeverity | null      // 한파
  snow: WarningSeverity | null      // 대설
  dry: WarningSeverity | null       // 건조
  titles: string[]                  // 발효 중 특보명 (예: 폭염경보)
  announcedAt: string
}

function severityOf(level: string): WarningSeverity | null {
  if (level === '경보') return 'warning'
  if (level === '주의보') return 'watch'
  return null
}

function maxSeverity(a: WarningSeverity | null, b: WarningSeverity | null): WarningSeverity | null {
  if (a === 'warning' || b === 'warning') return 'warning'
  return a ?? b
}

/** 조회 지역에 발효 중(matched)인 특보만 종류별로 요약. 없으면 null. */
export function summarizeActiveWarnings(warnings?: WeatherWarnings | null): ActiveWarningSummary | null {
  if (!warnings || warnings.status !== 'ok') return null
  const matched = warnings.warnings.filter((item) => item.matched)
  if (!matched.length) return null

  const summary: ActiveWarningSummary = {
    heat: null, rain: null, wind: null, typhoon: null, cold: null, snow: null, dry: null,
    titles: [],
    announcedAt: warnings.announced_at,
  }
  const kindKeys: Record<string, keyof Pick<ActiveWarningSummary, 'heat' | 'rain' | 'wind' | 'typhoon' | 'cold' | 'snow' | 'dry'>> = {
    폭염: 'heat', 호우: 'rain', 강풍: 'wind', 태풍: 'typhoon', 한파: 'cold', 대설: 'snow', 건조: 'dry',
  }
  for (const item of matched) {
    summary.titles.push(item.title)
    const key = kindKeys[item.kind]
    const severity = severityOf(item.level)
    if (key && severity) summary[key] = maxSeverity(summary[key], severity)
  }
  return summary
}

function severityLabel(severity: WarningSeverity) {
  return severity === 'warning' ? '경보' : '주의보'
}

function warningEvidence(active: ActiveWarningSummary, kinds: string[]) {
  const titles = active.titles.filter((title) => kinds.some((kind) => title.startsWith(kind)))
  const joined = titles.length ? titles.join('·') : active.titles.join('·')
  return `기상특보 ${joined} 발효 중`
}

/**
 * 발효 중 특보를 작업판단 카드에 덮어쓴다 (근거·출처 표기 포함).
 * - 폭염/한파 → 냉해·고온 카드, 호우/강풍/태풍/대설 → 방제 카드
 * - 호우·태풍 → 관수 보류 + 배수 점검, 병해 예찰 강화
 */
export function applyWarningsToCards(cards: AdvisoryCard[], active: ActiveWarningSummary | null): AdvisoryCard[] {
  if (!active) return cards

  return cards.map((card) => {
    if (card.title === '냉해·고온 위험') {
      if (active.heat) {
        return {
          ...card,
          tone: 'risk' as const,
          label: `폭염${severityLabel(active.heat)} 발효`,
          marker: '특보',
          description: active.heat === 'warning'
            ? '폭염경보가 발효 중입니다. 한낮 야외 작업을 피하고, 작업 시 매 2시간마다 20분 이상 휴식과 수분 섭취를 지키십시오.'
            : '폭염주의보가 발효 중입니다. 한낮 작업을 줄이고 그늘 휴식·수분 섭취를 자주 하십시오.',
          detail: `${warningEvidence(active, ['폭염'])} · ${card.detail}`,
          sourceIds: ['KMA_WARNING_LIVE', 'KMA_WARNING', 'RDA_HEAT'],
        }
      }
      if (active.cold) {
        return {
          ...card,
          tone: 'risk' as const,
          label: `한파${severityLabel(active.cold)} 발효`,
          marker: '특보',
          description: '한파특보가 발효 중입니다. 노지 모종 피복과 시설 보온·가온 장치를 즉시 점검하십시오.',
          detail: `${warningEvidence(active, ['한파'])} · ${card.detail}`,
          sourceIds: ['KMA_WARNING_LIVE', 'RDA_COLD'],
        }
      }
      return card
    }

    if (card.title === '방제 적합도') {
      const windLike = maxSeverity(active.wind, active.typhoon)
      const rainLike = maxSeverity(active.rain, active.typhoon)
      if (windLike || rainLike || active.snow) {
        const kinds = ['강풍', '태풍', '호우', '대설']
        const label = active.typhoon
          ? `태풍${severityLabel(active.typhoon)} 발효`
          : windLike
            ? `강풍${severityLabel(windLike)} 발효`
            : rainLike
              ? `호우${severityLabel(rainLike)} 발효`
              : `대설${severityLabel(active.snow!)} 발효`
        const description = windLike
          ? '강풍·태풍 특보가 발효 중입니다. 약제 살포는 비산 위험이 커 회피하고, 시설 고정과 자재 결박을 먼저 확인하십시오.'
          : rainLike
            ? '호우특보가 발효 중입니다. 약제 유실 위험이 커 방제를 미루고, 배수로와 침수 우려 포장을 먼저 점검하십시오.'
            : '대설특보가 발효 중입니다. 야외 방제 작업을 중단하고 시설 하중(적설)과 붕괴 위험을 먼저 확인하십시오.'
        return {
          ...card,
          tone: 'risk' as const,
          label,
          marker: '특보',
          description,
          detail: `${warningEvidence(active, kinds)} · ${card.detail}`,
          sourceIds: ['KMA_WARNING_LIVE', ...card.sourceIds.filter((id) => id !== 'KMA_WARNING_LIVE')],
        }
      }
      return card
    }

    if (card.title === '관수 필요도') {
      const rainLike = maxSeverity(active.rain, active.typhoon)
      if (rainLike) {
        return {
          ...card,
          tone: 'watch' as const,
          label: '보류 — 배수 점검',
          marker: '특보',
          description: '호우·태풍 특보가 발효 중입니다. 관수는 보류하고 배수로 정비, 침수·과습 피해 예방을 우선하십시오.',
          detail: `${warningEvidence(active, ['호우', '태풍'])} · ${card.detail}`,
          sourceIds: ['KMA_WARNING_LIVE', 'RDA_PEPPER_SOIL_WATER', 'FAO56_ET'],
        }
      }
      return card
    }

    if (card.title === '병해 위험') {
      const rainLike = maxSeverity(active.rain, active.typhoon)
      if (rainLike && card.tone === 'good') {
        return {
          ...card,
          tone: 'watch' as const,
          label: '주의',
          marker: '특보',
          description: '호우·태풍 특보가 발효 중입니다. 강우 후 잎 젖음이 길어질 수 있어 병해 예찰을 강화하십시오.',
          detail: `${warningEvidence(active, ['호우', '태풍'])} · ${card.detail}`,
          sourceIds: ['KMA_WARNING_LIVE', 'RDA_ANTHRACNOSE_RAIN', 'UCANR_WETNESS', 'UMN_DSS'],
        }
      }
      return card
    }

    return card
  })
}

export function makeFarmWorkCards(data: WeatherAll, activeWarnings?: ActiveWarningSummary | null): AdvisoryCard[] {
  const next24 = summarizeNext24Hours(data)
  const {
    rain24,
    rain24Measurement,
    windMin,
    windMax,
    minTemp,
    maxTemp,
    avgHumidity,
    wetSignalCount,
    precipitationTypeSignalCount,
    popMax,
    lightningSlotCount,
  } = next24
  const rainDecisionMinimum = rain24 ?? rain24Measurement.lowerBoundMm
  const rainDecisionField: keyof RainDecimalTerms = rain24 != null ? 'valueMm' : 'lowerBoundMm'
  const compareRainDecision = (threshold: number) => (
    compareMeasurementFieldToNumber(rain24Measurement, rainDecisionField, threshold)
  )
  const compareRainLower = (threshold: number) => (
    compareMeasurementFieldToNumber(rain24Measurement, 'lowerBoundMm', threshold)
  )
  const compareRainUpper = (threshold: number) => (
    compareMeasurementFieldToNumber(rain24Measurement, 'upperBoundMm', threshold)
  )
  const rainText = formatPrecipitation(rain24Measurement)
  const rainIsUnknown = rain24Measurement.isMissing
  const rainIsBounded = !rainIsUnknown && rain24Measurement.valueMm == null
  const rainMayOccur = hasPossibleRainAmount(rain24Measurement)
  const rainAmountConflictsWithType = precipitationTypeSignalCount > 0
    && rain24Measurement.valueMm === 0
  const rainNeedsConfirmation = rainIsUnknown || rainAmountConflictsWithType
  const rainConfirmationDetail = rainAmountConflictsWithType
    ? `강수 형태 예보 ${precipitationTypeSignalCount}구간 · 정량 강수 ${rainText}`
    : `24시간 강수 ${rainText}`
  const sprayRainNeedsConfirmation = rainNeedsConfirmation || (
    rainIsBounded
    && (compareRainLower(SPRAY_RAIN_RISK_MM) ?? -1) <= 0
    && (rain24Measurement.upperBoundMm == null || (compareRainUpper(SPRAY_RAIN_RISK_MM) ?? 1) > 0)
  )
  const irrigationRangeCrossesThreshold = rainIsBounded && (
    ((compareRainLower(IRRIGATION_RAIN_LOW_MM) ?? -1) < 0
      && (rain24Measurement.upperBoundMm == null || (compareRainUpper(IRRIGATION_RAIN_LOW_MM) ?? 0) >= 0))
    || ((compareRainLower(IRRIGATION_RAIN_DEFER_MM) ?? -1) < 0
      && (rain24Measurement.upperBoundMm == null || (compareRainUpper(IRRIGATION_RAIN_DEFER_MM) ?? 0) >= 0))
  )
  const irrigationRainNeedsConfirmation = rainNeedsConfirmation || irrigationRangeCrossesThreshold

  // 출처: 기상청 초단기예보 LGT(낙뢰, kA·킬로암페어, 0=없음).
  // 낙뢰 신호가 1개 슬롯이라도 있으면 다른 판단보다 앞세워 위험 카드를 띄운다.
  const lightning: AdvisoryCard | null = lightningSlotCount > 0
    ? {
      title: '낙뢰 위험',
      label: '작업 중단',
      marker: '낙뢰',
      tone: 'risk',
      description: '낙뢰 신호가 있습니다. 노지 작업을 중단하고 건물·차량 안으로 대피하십시오. 농기계·금속 시설물에서 떨어지십시오.',
      detail: `낙뢰 신호 ${lightningSlotCount}구간 · 기상청 초단기예보 LGT`,
      sourceIds: ['KMA_LGT'],
    }
    : null

  const spray: AdvisoryCard = (() => {
    if ((compareRainDecision(SPRAY_RAIN_RISK_MM) ?? -1) > 0 || (popMax ?? 0) >= 60) {
      return {
        title: '방제 적합도',
        label: '피하기',
        marker: '강수',
        tone: 'risk',
        description: '비 예보가 있어 약제 유실과 방제 효율 저하 가능성이 큽니다. 약제 라벨의 강우 전후 제한을 먼저 확인하십시오.',
        detail: `24시간 강수 ${rainText} · 강수확률 최대 ${popMax ?? '-'}%`,
        sourceIds: ['NAAS_SPRAY_MANUAL', 'PSIS_SAFE_USE', 'MSU_RAINFAST', 'NPIC_LABEL'],
      }
    }
    if ((windMax ?? 0) > PREFERRED_SPRAY_WIND_MAX_MS) {
      return {
        title: '방제 적합도',
        label: '피하기',
        marker: '풍속',
        tone: 'risk',
        description: '권장 상한보다 바람이 강할 수 있습니다. 인접 포장·수계·민가 방향을 보고 작업을 미루십시오.',
        detail: `최대풍속 ${formatNumber(windMax, 'm/s')} · 일반 권장 ${PREFERRED_SPRAY_WIND_MIN_MS}~${PREFERRED_SPRAY_WIND_MAX_MS}m/s`,
        sourceIds: ['NAAS_SPRAY_MANUAL', 'PSIS_SAFE_USE', 'PES_WIND', 'NPIC_LABEL'],
      }
    }
    if ((windMin != null && windMin < PREFERRED_SPRAY_WIND_MIN_MS) || (maxTemp ?? 0) >= 30 || (avgHumidity ?? 100) <= 30) {
      return {
        title: '방제 적합도',
        label: '조건 확인',
        marker: '확인',
        tone: 'watch',
        description: '무풍·약풍은 역전층 가능성, 고온·건조는 비산·휘산 가능성이 있습니다. 현장 풍향과 라벨 조건을 확인하십시오.',
        detail: `최소풍속 ${formatNumber(windMin, 'm/s')} · 최고 기온 ${formatNumber(maxTemp, '°C')} · 평균습도 ${formatNumber(avgHumidity, '%')}`,
        sourceIds: ['NAAS_SPRAY_MANUAL', 'PSIS_SAFE_USE', 'PES_WIND', 'NPIC_LABEL'],
      }
    }
    if (sprayRainNeedsConfirmation) {
      return {
        title: '방제 적합도',
        label: '강수 확인 필요',
        marker: rainIsUnknown ? '자료 없음' : '강수 확인',
        tone: 'watch',
        description: rainAmountConflictsWithType
          ? '강수 형태 예보와 정량 강수량이 일치하지 않아 방제 적합도를 확정할 수 없습니다. 최신 예보와 현장 강우를 확인하십시오.'
          : rainIsBounded
            ? '강수량이 범위로 제공되어 방제 기준 충족 여부를 확정할 수 없습니다. 최신 예보와 현장 강우를 확인하십시오.'
            : '강수량 일부 구간이 비어 있어 방제 적합도를 확정할 수 없습니다. 최신 예보와 현장 강우를 확인하십시오.',
        detail: `${rainConfirmationDetail} · 강수확률 최대 ${popMax ?? '-'}%`,
        sourceIds: ['NAAS_SPRAY_MANUAL', 'PSIS_SAFE_USE', 'MSU_RAINFAST', 'NPIC_LABEL'],
      }
    }
    return {
      title: '방제 적합도',
      label: '가능',
      marker: '적합',
      tone: 'good',
      description: '강수와 비산 부담이 낮습니다. 그래도 약제 라벨·풍향·주변 민감지역 확인 후 작업하십시오.',
      detail: `24시간 강수 ${rainText} · 풍속 ${formatNumber(windMin, 'm/s')}~${formatNumber(windMax, 'm/s')}`,
      sourceIds: ['NAAS_SPRAY_MANUAL', 'PSIS_SAFE_USE', 'PES_WIND', 'NPIC_LABEL', 'MSU_RAINFAST'],
    }
  })()

  const irrigation: AdvisoryCard = (() => {
    if ((compareRainDecision(IRRIGATION_RAIN_DEFER_MM) ?? -1) >= 0 || (popMax ?? 0) >= 70) {
      return {
        title: '관수 필요도',
        label: '보류',
        marker: '관수',
        tone: 'good',
        description: '예상 강수가 충분합니다. 관수보다 배수로와 과습 포장을 먼저 확인하십시오.',
        detail: `예상 강수 ${rainText} · 강수확률 최대 ${popMax ?? '-'}%`,
        sourceIds: ['RDA_PEPPER_SOIL_WATER', 'FAO56_ET'],
      }
    }
    if (irrigationRainNeedsConfirmation) {
      return {
        title: '관수 필요도',
        label: '강수 확인 필요',
        marker: rainIsUnknown ? '자료 없음' : '강수 확인',
        tone: 'watch',
        description: rainAmountConflictsWithType
          ? '강수 형태 예보와 정량 강수량이 일치하지 않아 관수 필요도를 확정할 수 없습니다. 토양수분과 최신 예보를 함께 확인하십시오.'
          : rainIsBounded
            ? '강수량 범위가 관수 판단 기준을 걸쳐 있어 관수 필요도를 확정할 수 없습니다. 토양수분과 최신 예보를 함께 확인하십시오.'
            : '강수량 자료가 불완전해 관수 필요도를 확정할 수 없습니다. 토양수분과 최신 예보를 함께 확인하십시오.',
        detail: rainConfirmationDetail,
        sourceIds: ['RDA_PEPPER_SOIL_WATER', 'FAO56_ET'],
      }
    }
    if (rainDecisionMinimum != null && (compareRainDecision(IRRIGATION_RAIN_LOW_MM) ?? 0) < 0 && ((maxTemp ?? 0) >= 30 || (avgHumidity ?? 100) <= 55)) {
      return {
        title: '관수 필요도',
        label: '현장 확인 높음',
        marker: '관수',
        tone: 'risk',
        description: '비가 적고 고온·건조 조건입니다. 점적관수 라인과 근권 토양수분을 먼저 확인하십시오.',
        detail: `24시간 강수 ${rainText} · 최고 기온 ${formatNumber(maxTemp, '°C')} · 평균습도 ${formatNumber(avgHumidity, '%')}`,
        sourceIds: ['RDA_PEPPER_SOIL_WATER', 'FAO56_ET', 'RDA_HEAT'],
      }
    }
    if (rainDecisionMinimum != null && (compareRainDecision(IRRIGATION_RAIN_LOW_MM) ?? 0) < 0) {
      return {
        title: '관수 필요도',
        label: '토양수분 점검',
        marker: '수분',
        tone: 'watch',
        description: '예상 강수가 적습니다. 활착기·엽채류·시설재배지는 오전 토양수분을 확인하십시오.',
        detail: `24시간 강수 ${rainText}`,
        sourceIds: ['RDA_PEPPER_SOIL_WATER', 'FAO56_ET'],
      }
    }

    return {
      title: '관수 필요도',
      label: '낮음',
      marker: '낮음',
      tone: 'good',
      description: '관수 긴급도는 낮습니다. 작물 생육단계와 토양수분을 함께 보십시오.',
      detail: `24시간 강수 ${rainText}`,
      sourceIds: ['RDA_PEPPER_SOIL_WATER', 'FAO56_ET'],
    }
  })()

  const temperature: AdvisoryCard = (() => {
    if ((minTemp ?? 99) <= 0) {
      return {
        title: '냉해·고온 위험',
        label: '저온피해 경계',
        marker: '저온',
        tone: 'risk',
        description: '영하권 예보입니다. 노지 모종은 부직포·비닐 피복, 시설은 보온·가온 장치를 점검하십시오.',
        detail: `최저 기온 ${formatNumber(minTemp, '°C')}`,
        sourceIds: ['RDA_COLD'],
      }
    }
    if ((maxTemp ?? -99) >= 35) {
      return {
        title: '냉해·고온 위험',
        label: '폭염 경보권',
        marker: '고온',
        tone: 'risk',
        description: '기상청 폭염경보 기준에 가까운 고온입니다. 낮 작업을 피하고 온열질환 예방수칙을 적용하십시오.',
        detail: `최고 기온 ${formatNumber(maxTemp, '°C')}`,
        sourceIds: ['KMA_WARNING', 'RDA_HEAT'],
      }
    }
    if ((maxTemp ?? -99) >= 33) {
      return {
        title: '냉해·고온 위험',
        label: '폭염 주의권',
        marker: '고온',
        tone: 'risk',
        description: '폭염주의보 기준에 가까운 고온입니다. 차광·환기·오전 관수와 작업자 휴식을 우선하십시오.',
        detail: `최고 기온 ${formatNumber(maxTemp, '°C')}`,
        sourceIds: ['KMA_WARNING', 'RDA_HEAT'],
      }
    }
    if ((minTemp ?? 99) <= 5 || (maxTemp ?? -99) >= 30) {
      return {
        title: '냉해·고온 위험',
        label: '주의',
        marker: '주의',
        tone: 'watch',
        description: '저온 또는 고온 스트레스 가능성이 있습니다. 어린 모종·시설 내부 환경을 확인하십시오.',
        detail: `최저 ${formatNumber(minTemp, '°C')} · 최고 ${formatNumber(maxTemp, '°C')}`,
        sourceIds: ['RDA_COLD', 'RDA_HEAT'],
      }
    }
    return {
      title: '냉해·고온 위험',
      label: '안정',
      marker: '안정',
      tone: 'good',
      description: '큰 저온·고온 위험은 낮습니다. 일반 생육 관찰 위주로 관리하십시오.',
      detail: `최저 ${formatNumber(minTemp, '°C')} · 최고 ${formatNumber(maxTemp, '°C')}`,
      sourceIds: ['RDA_COLD', 'KMA_WARNING'],
    }
  })()

  const disease: AdvisoryCard = (() => {
    if (((avgHumidity ?? 0) >= HUMID_DISEASE_RISK && (compareRainDecision(2) ?? -1) >= 0) || wetSignalCount >= 4) {
      return {
        title: '병해 위험',
        label: '예찰 강화',
        marker: '병해',
        tone: 'risk',
        description: '강수·고습 조건으로 잎 젖음이 길어질 수 있습니다. 잿빛곰팡이·노균병 등 병해 예찰을 강화하십시오.',
        detail: `평균습도 ${formatNumber(avgHumidity, '%')} · 24시간 강수 ${rainText} · 강수/습윤 신호 ${wetSignalCount}구간`,
        sourceIds: ['RDA_ANTHRACNOSE_RAIN', 'UCANR_WETNESS', 'UMN_DSS', 'KIM_2006_LWD'],
      }
    }
    if (rainNeedsConfirmation) {
      return {
        title: '병해 위험',
        label: '강수 확인 필요',
        marker: '자료 없음',
        tone: 'watch',
        description: rainAmountConflictsWithType
          ? '강수 형태 예보와 정량 강수량이 일치하지 않아 강수 기반 병해 위험을 확정할 수 없습니다. 잎 젖음과 포장 습도를 확인하십시오.'
          : '강수량 자료가 불완전해 강수 기반 병해 위험을 확정할 수 없습니다. 잎 젖음과 포장 습도를 확인하십시오.',
        detail: `평균습도 ${formatNumber(avgHumidity, '%')} · ${rainConfirmationDetail}`,
        sourceIds: ['RDA_ANTHRACNOSE_RAIN', 'UCANR_WETNESS', 'UMN_DSS'],
      }
    }
    if ((avgHumidity ?? 0) >= HUMID_DISEASE_WATCH || rainMayOccur || wetSignalCount > 0 || (popMax ?? 0) >= 50) {
      return {
        title: '병해 위험',
        label: '주의',
        marker: '확인',
        tone: 'watch',
        description: '강수 또는 높은 습도 신호가 있습니다. 밀식 구간, 하엽, 시설 내부 결로를 살피십시오.',
        detail: `평균습도 ${formatNumber(avgHumidity, '%')} · 24시간 강수 ${rainText} · 강수확률 최대 ${popMax ?? '-'}%`,
        sourceIds: ['RDA_ANTHRACNOSE_RAIN', 'UCANR_WETNESS', 'UMN_DSS'],
      }
    }

    return {
      title: '병해 위험',
      label: '낮음',
      marker: '안정',
      tone: 'good',
      description: '강수·고습 부담이 낮습니다. 정기 예찰 수준으로 관리하십시오.',
      detail: `평균습도 ${formatNumber(avgHumidity, '%')} · 24시간 강수 ${rainText}`,
      sourceIds: ['RDA_ANTHRACNOSE_RAIN', 'UCANR_WETNESS'],
    }
  })()

  const cards = lightning ? [lightning, spray, irrigation, temperature, disease] : [spray, irrigation, temperature, disease]
  return applyWarningsToCards(cards, activeWarnings ?? null)
}

function fmtDate(yyyymmdd: string) {
  if (!yyyymmdd || yyyymmdd.length !== 8) return yyyymmdd
  const d = new Date(`${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`)
  const day = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()]
  return `${d.getMonth() + 1}/${d.getDate()} (${day})`
}

export function makeDailyGuidance(day: WeatherDayItem): DailyGuidance {
  const rainMeasurement = parseRainMeasurement(
    day.pcp_total_measurement ?? day.pcp_total_label ?? day.pcp_total,
  )
  const rainMinimumField: keyof RainDecimalTerms = rainMeasurement.valueMm != null
    ? 'valueMm'
    : 'lowerBoundMm'
  const compareRainMinimum = (threshold: number) => (
    compareMeasurementFieldToNumber(rainMeasurement, rainMinimumField, threshold)
  )
  const maxTemp = parseWeatherNumber(day.tmx)
  const minTemp = parseWeatherNumber(day.tmn)
  const humidity = day.reh_avg ?? null
  const wind = day.wsd_max ?? null
  const pop = day.pop_max ?? 0
  const hasPrecipitationTypeForecast = hasPrecipitationType(day.pty_noon)
    || day.slots.some((slot) => hasPrecipitationType(slot.pty))
  const rainMayOccur = hasPossibleRainAmount(rainMeasurement)
  const rainAmountConflictsWithType = hasPrecipitationTypeForecast
    && rainMeasurement.valueMm === 0

  const alerts: string[] = []
  let tone: AdvisoryTone = 'good'

  if ((compareRainMinimum(5) ?? -1) >= 0 || pop >= 70) {
    alerts.push('방제·수확은 강수 뒤로 조정')
    tone = 'risk'
  } else if ((compareRainMinimum(0) ?? -1) > 0 || pop >= 50) {
    alerts.push('방제 전 강수 레이더 확인')
    tone = 'watch'
  } else if (rainAmountConflictsWithType) {
    alerts.push('강수 형태 예보 확인 후 작업 판단')
    tone = 'watch'
  } else if (rainMeasurement.valueMm == null && rainMayOccur) {
    alerts.push('강수량 범위 확인 후 작업 판단')
    tone = 'watch'
  } else if ((wind ?? 0) > PREFERRED_SPRAY_WIND_MAX_MS) {
    alerts.push('바람 잦아드는 시간대 선택')
    tone = 'watch'
  } else if (rainMeasurement.isMissing) {
    alerts.push('강수량 자료 확인 후 작업 판단')
    tone = 'watch'
  } else {
    alerts.push('방제·정식 작업 검토 가능')
  }

  if (rainMeasurement.isMissing && (compareRainMinimum(0) ?? -1) > 0) {
    alerts.push('일부 강수량 자료 확인 필요')
  }

  if ((maxTemp ?? 0) >= 33) {
    alerts.push('낮 작업 최소화·차광·환기·휴식 강화')
    tone = 'risk'
  } else if ((maxTemp ?? 0) >= 30) {
    alerts.push('차광·환기·오전 관수 점검')
    tone = tone === 'risk' ? 'risk' : 'watch'
  }
  if ((minTemp ?? 99) <= 0) {
    alerts.push('부직포·비닐 피복 또는 시설 보온')
    tone = 'risk'
  } else if ((minTemp ?? 99) <= 5) {
    alerts.push('모종·시설 보온 대비')
    tone = tone === 'risk' ? 'risk' : 'watch'
  }
  if ((humidity ?? 0) >= HUMID_DISEASE_RISK || (compareRainMinimum(0) ?? -1) > 0) {
    alerts.push('병해 예찰 강화')
    tone = tone === 'good' ? 'watch' : tone
  }
  if (alerts.length === 1) alerts.push('토양수분·생육 상태 일반 점검')

  return {
    date: fmtDate(day.date),
    tone,
    title: tone === 'risk' ? '작업 조정 필요' : tone === 'watch' ? '주의 작업일' : '작업 가능일',
    detail: alerts.join(' · '),
  }
}
