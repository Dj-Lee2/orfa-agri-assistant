import type { CalendarBasis } from '@/types/calendar'

// basis 배지 3종 문안 (docs/03 §4-1(a)) — 정밀도 등급이 아니라 "무엇에 반응하는가" 명세.
// ● 툴팁에는 1단계 추가문(§4-2: 전국 평균 기온 고지)을 항상 붙인다.

export const BADGE_GLYPH: Record<CalendarBasis, string> = {
  gdd: '●',
  offset: '○',
  input: '▣',
}

export const BADGE_LABEL: Record<CalendarBasis, string> = {
  gdd: '심는 날 + 기온 자료를 따라 움직임',
  offset: '심는 날만 따라 움직임(기온·지역 무관)',
  input: '내가 정한 날',
}

export function badgeTooltip(
  basis: CalendarBasis,
  weatherLabel: string,
  // 지역(관측소 지점) 반영 여부. 미지정 시 라벨로 추정('관측소' 포함 = 지점 곡선).
  isStation: boolean = weatherLabel.includes('관측소'),
): string {
  if (basis === 'gdd') {
    // 2단계(지점) 모드에서는 "전국 평균" 문안이 거짓이 되므로 관측소 문안으로 바꾼다.
    const source = isStation
      ? '가장 가까운 기상청 관측소의 평년기온으로 계산한 값입니다. 여러분 밭의 실제 기온이 아닙니다.'
      : '이 날짜는 전국 평균 기온으로 계산한 값입니다. 여러분 지역 기온으로 계산한 값이 아닙니다.'
    return `이 날짜는 심는 날 이후 기온(벼는 기온×일장 반응)이 쌓여 작물·품종의 목표에 닿는 날입니다. 기온 자료가 바뀌면 날짜가 바뀝니다. 현재 기온 자료: ${weatherLabel}. ${source}`
  }
  if (basis === 'offset') {
    return '정식일 +25~30일처럼 고정된 간격입니다. 기후·지역의 영향이 없다는 뜻이 아니라, 이 모델이 계산하지 않는다는 뜻입니다.'
  }
  return '여러분이 입력한 값 그대로입니다.'
}
