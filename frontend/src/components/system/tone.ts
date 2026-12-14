/** ORFA UI 상태 4단계 — 모든 화면이 같은 뜻·같은 모양으로 쓴다.
 *  neutral 보통(할 일 없음) · info 확인(알아 두면 좋음) · caution 주의(행동을 바꿔야 함) · danger 위험(피해 가능·특보)
 *  노랑·빨강은 caution·danger에서만 나온다. */
export type Tone = 'neutral' | 'info' | 'caution' | 'danger'

export const TONE_LABEL: Record<Tone, string> = {
  neutral: '보통',
  info: '확인',
  caution: '주의',
  danger: '위험',
}

/** 배지 색 */
export const TONE_BADGE: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-secondary text-foreground ring-1 ring-inset ring-border',
  caution: 'bg-caution-soft text-caution ring-1 ring-inset ring-caution-line',
  danger: 'bg-danger-soft text-danger ring-1 ring-inset ring-danger-line',
}

/** 카드·목록 줄 왼쪽 띠(주의·위험만) */
export const TONE_ACCENT: Record<Tone, string> = {
  neutral: '',
  info: '',
  caution: 'before:bg-caution',
  danger: 'before:bg-danger',
}

