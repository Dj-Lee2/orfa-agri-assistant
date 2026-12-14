// 작기 캘린더 API 타입 — backend docs/03 §6-2 스키마 대응

export type CalendarBasis = 'gdd' | 'offset' | 'input'

export type CalendarCultivar = {
  name: string
  critical_daylength: string
  standard_heading: string | null
}

export type CalendarCrop = {
  key: string
  name: string
  category: string
  group: string
  start_label: string
  color: string
  /** 벼(v2 로직)만: 온도×일장 모형 품종 목록 */
  cultivars?: CalendarCultivar[]
}

export type CalendarLogic = 'v1' | 'v2'

export type CalendarStation = {
  stn_id: string
  name: string
  distance_km: number
}

/** 기온 자료 창 — recent15 = 최근 15년 이동 평년(매년 갱신, 기본), wmo30 = 1991–2020 고정 평년(대조용) */
export type CalendarNormalsWindow = 'recent15' | 'wmo30'

export type CalendarWeatherMeta = {
  status: 'scenario' | 'normals_national' | 'normals_station'
  label: string
  period: string
  source: string
  station: CalendarStation | null
  resolution: string
  window?: CalendarNormalsWindow
  built_at?: string | null
  /** 설정된 창의 산출물이 없어 wmo30 으로 내려온 상태 */
  window_fallback?: boolean
}

export type CalendarCropsResponse = {
  status: string
  logic?: CalendarLogic
  crops: CalendarCrop[]
  weather: CalendarWeatherMeta
  region?: { enabled: boolean }
  normals?: { default: CalendarNormalsWindow; available: CalendarNormalsWindow[] }
  this_year?: {
    enabled: boolean
    observed_available: boolean
    observed_updated_at?: string | null
    observed_station_count?: number
    observed_latest?: string | null
  }
}

/** 올해 모드에서 ● 항목의 기온 출처 — 그 날짜까지 어느 구간(실측/예보/평년)의 기온이 쌓였나 */
export type CalendarSource = 'observed' | 'forecast' | 'normal'

export type CalendarItem = {
  type: string
  name: string
  ranged: boolean
  doy_raw: number[]
  date: string
  date_end: string | null
  year_offset: number
  basis: CalendarBasis
  basis_detail: string
  text: string
  source?: CalendarSource
}

export type CalendarMode = 'normal' | 'this_year'

export type CalendarThisYearMeta = {
  enabled: boolean
  today: string
  observed:
    | { available: true; from: string; through: string; days: number; gaps: number }
    | { available: false; reason: string }
  forecast:
    | { available: true; from: string; through: string; days: number; short_days?: number; mid_days?: number }
    | { available: false; reason: string; pending?: boolean } // pending: 서버가 뒤에서 받는 중 — 잠시 뒤 다시 조회
  normals_from: string | null
  observed_updated_at: string | null
}

export type CalendarWaterStage = {
  stage: number
  name: string
  date: string
  date_end: string
  year_offset: number
  depth_cm: number
  basis: CalendarBasis
  basis_detail: string
  source?: CalendarSource
}

export type CalendarNotice = {
  code: string
  text: string
}

export type CalendarScheduleMeta = {
  crop_key: string
  crop_name: string
  crop_color: string | null
  start_date: string
  start_label: string
  season_end_date: string
  counts: { total: number; gdd: number; offset: number; input: number }
  weather: CalendarWeatherMeta
  region: {
    enabled: boolean
    applied: boolean
    reason?: string
    code?: string
    sido?: string
    sigungu?: string
    station_name?: string
    distance_km?: number
  }
  engine: {
    base_temperature: number
    growth_gdd: number | number[] | null
    gdd_method: string
    upper_limit: number
    logic?: CalendarLogic
  }
  logic?: CalendarLogic
  cultivar?: {
    name: string | null
    ecotype: string
    critical_daylength: string
    fbd_value: number
    fbd_source: 'cultivar' | 'ecotype_mean'
    standard_heading: string | null
  } | null
  verification?: { status: string; text: string }
  this_year?: CalendarThisYearMeta
}

export type CalendarScheduleResponse = {
  meta: CalendarScheduleMeta
  schedules: CalendarItem[]
  events: CalendarItem[]
  water_level: CalendarWaterStage[]
  hidden: CalendarNotice[]
  notices: CalendarNotice[]
}
