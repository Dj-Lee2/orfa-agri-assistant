import type { CalendarSource } from '@/types/calendar'

// 올해 모드 ● 항목의 기온 출처 표시(실측/예보/평년) 문안. 금칙어 없음.

export const SOURCE_LABEL: Record<CalendarSource, string> = {
  observed: '실측',
  forecast: '예보',
  normal: '평년',
}

export const SOURCE_TOOLTIP: Record<CalendarSource, string> = {
  observed: '이 날짜까지 쌓인 기온이 모두 기상청 관측소 실측값입니다.',
  forecast: '이 날짜까지 쌓인 기온에 실측과 오늘부터의 단기·중기예보가 들어 있습니다. 예보가 바뀌면 날짜가 바뀝니다.',
  normal: '이 날짜 앞 일부 구간은 아직 오지 않은 날이라 평년 기온으로 채웠습니다. 날이 지나 실측이 쌓이면 날짜가 바뀝니다.',
}
