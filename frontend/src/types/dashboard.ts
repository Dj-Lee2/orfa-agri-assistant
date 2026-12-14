export type PrecipitationQualifier = 'none' | 'exact' | 'less_than' | 'range' | 'at_least' | 'missing' | 'invalid'

export interface PrecipitationMeasurement {
  label: string
  value_mm: number | null
  lower_bound_mm: number | null
  upper_bound_mm: number | null
  qualifier: PrecipitationQualifier
  is_missing: boolean
}

export interface WeatherNow {
  status: string
  base_date: string
  base_time: string
  data: Partial<{
    T1H: string  // 기온
    REH: string  // 습도
    WSD: string  // 풍속
    PTY: string  // 강수형태(label)
    RN1: string  // 1시간 강수
    VEC: string  // 풍향
  }>
}

export interface WeatherHourItem {
  date: string
  time: string
  sky?: string
  pty?: string
  temp?: string
  humidity?: string
  wind?: string
  rain1h?: string
  rain1h_measurement?: PrecipitationMeasurement
  vec?: string        // 풍향(도) — 초단기예보 VEC
  vec_label?: string  // 풍향 16방위 라벨
  lgt?: string        // 낙뢰(kA) — 초단기예보 LGT, 0=없음
  lgt_label?: string
}

export interface WeatherDaySlot {
  time: string
  temp?: string
  sky?: string
  pty?: string
  pop?: string
  pcp?: number | null
  pcp_label?: string
  pcp_measurement?: PrecipitationMeasurement
  reh?: string
  wsd?: string
  vec?: string
  vec_label?: string
  sno?: string
  sno_cm?: number
}

export interface WeatherDayItem {
  date: string
  tmn: string | null
  tmx: string | null
  pop_max: number | null
  sky_noon: string | null
  pty_noon: string | null
  temp_pm?: string | null
  reh_avg?: number | null
  wsd_avg?: number | null
  wsd_max?: number | null
  pcp_total?: number | null
  pcp_total_label?: string
  pcp_total_measurement?: PrecipitationMeasurement
  /** 하루 신적설 합계(cm). 0이면 눈 없음, null이면 자료 없음 */
  sno_total_cm?: number | null
  /** 단기예보 연장일(+4·5일) — 강수·눈·바람이 양이 아니라 정도(약한 비 등)로만 온다 */
  extended?: boolean
  rain_level?: string | null
  snow_level?: string | null
  wind_level?: string | null
  slots: WeatherDaySlot[]
}

export interface WeatherRegionSearchItem {
  sido: string
  sigungu: string
  dong: string
  ri?: string
  label: string
  level: 'sido' | 'sigungu' | 'dong' | 'custom'
}

export interface WeatherForecastArea {
  value: string
  label: string
}

export interface WeatherWarningItem {
  title: string           // 폭염경보
  kind: string            // 폭염
  level: string           // 경보 | 주의보
  regions_text: string    // 통보문 원문 지역 텍스트(전국)
  matched: boolean        // 조회 지역 발효 여부
  matched_scope: string   // sido_all | sido_except | sigungu | sido | ''
  matched_regions: string[]  // 매칭된 특보구역 토큰 (예: 나주동남부)
  applicability?: 'matched' | 'unmatched' | 'unknown'
}

export interface WeatherWarnings {
  status: 'ok' | 'unavailable'
  source: string
  message?: string
  announced_at: string
  warnings: WeatherWarningItem[]
  region: {
    sido: string
    sigungu: string
    has_match: boolean
    has_unknown?: boolean
    has_broad?: boolean
  }
}

export interface WeatherNormalDay {
  date: string
  tmax: number
  tmin: number
}

/** 일별 예보 날짜의 평년 기온(1991–2020, 시군구 최근접 기상청 관측소). 지역을 못 찾으면 응답에 없다. */
export interface WeatherNormals {
  station: string
  stn_id: string
  distance_km?: number | null
  period: string
  days: WeatherNormalDay[]
}

export interface WeatherAll {
  status: 'ok' | 'error' | 'needs_location_choice'
  label: string
  requested_label?: string
  matched_as?: string
  nx?: number
  ny?: number
  grid_level?: 'sido' | 'sigungu' | 'dong' | 'custom'
  is_representative?: boolean
  requires_forecast_area?: boolean
  forecast_areas?: WeatherForecastArea[]
  forecast_area?: string
  resolved_from_multiple?: boolean
  message?: string
  now: WeatherNow
  hourly: { status: string; base_date: string; base_time: string; items: WeatherHourItem[] }
  daily: { status: string; base_date: string; base_time: string; days: WeatherDayItem[] }
  normals?: WeatherNormals
  /** 기상청 중기예보 — 단기예보 다음 날부터 10일 뒤까지 */
  outlook?: WeatherOutlook
  /** 농진청 농업기상 관측 — 시군구 안 관측지점의 지난 7일 */
  agri?: AgriWeatherRecent
}

export interface WeatherOutlookDay {
  date: string
  sky_am: string | null
  sky_pm: string | null
  pop_am: number | null
  pop_pm: number | null
  pop_max: number | null
  tmin: number | null
  tmax: number | null
}

export interface WeatherOutlook {
  base: string
  region: string
  days: WeatherOutlookDay[]
}

export interface AgriWeatherDay {
  date: string
  temp: number | null
  tmax: number | null
  tmin: number | null
  humidity: number | null
  rain: number | null
  solar: number | null
  sun_minutes: number | null
  soil_temp: number | null
  soil_moisture: number | null
}

export interface AgriWeatherRecent {
  station: string
  period: [string, string]
  days: AgriWeatherDay[]
  summary: {
    rain_total: number | null
    rain_days: number
    soil_moisture: number | null
    soil_moisture_change: number | null
    soil_temp: number | null
    solar_avg: number | null
  }
}

export interface SoilItem {
  pnu_code?: string
  stdg_cd?: string
  address: string
  year: string
  exam_day: string
  exam_type: string
  acid: string
  vldpha: string
  vldsia: string
  om: string
  mg: string
  k: string
  ca: string
  elcd: string
  field_scores?: Record<string, { score: number | null; status: string; value?: number }>
  overall_score?: number | null
}

export interface SoilScoreSummary {
  count: number
  avg_score: number
  min_score: number
  max_score: number
  grade: string
  field_averages: Record<string, { label: string; avg_score: number }>
}

export interface FertilizerPrescriptionItem {
  crop_code: string
  crop_name: string
  pre_n: string
  pre_p: string
  pre_k: string
  post_n: string
  post_p: string
  post_k: string
  pnu_code: string
  address: string
  rice_qlt_code?: string
  rice_qlt_name?: string
  compost_cattl: string
  compost_pig: string
  compost_chick: string
  compost_mix: string
  animix_ratio_cattl?: string
  animix_ratio_pig?: string
  animix_ratio_chick?: string
  animix_ratio_sawdust?: string
}

export interface AddressItem {
  code: string
  name: string
  address?: string
  region_cd?: string
  full_address?: string
}
