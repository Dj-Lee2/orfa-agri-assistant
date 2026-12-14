import type { CalendarItem } from '@/types/calendar'
import { daysBetween, parseIsoDate } from './calendar-format'

// 간트 인터랙션 순수 로직 (ADDENDUM §C · ADDENDUM-2 §F). 렌더(CalendarGantt.tsx)와
// 분리해 vitest 로 단위 검증한다(이 저장소는 jsdom 미설치 — 순수 함수 + 소스 구조 단언).
//
// 축 좌표는 **절대 달력 일련값**(고정 기준일 기준 일수)이다. 심는 날 기준 상대좌표가
// 아니라 절대좌표를 써야, 심는 날 막대를 드래그할 때 막대가 커서를 따라 움직인다
// (심는 날 상대좌표면 심는 날은 항상 0에 고정돼 세상이 반대로 움직이는 착시가 난다).

const ANCHOR = '2000-01-01' // 고정 기준일(임의) — startDate 가 바뀌어도 축 원점은 불변
export const DAY_MS = 86400000

export function isoToSerial(iso: string): number {
  return daysBetween(ANCHOR, iso)
}

/** ISO 날짜에 정수 일수를 더한 새 ISO 날짜(로컬, 하루 격자 — 가짜 정밀도 없음). */
export function shiftIsoDate(iso: string, deltaDays: number): string {
  const d = parseIsoDate(iso)
  d.setDate(d.getDate() + deltaDays)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 작업일정 표 행 키 — 간트 막대와 표 행이 같은 키를 써야 양방향 강조가 맞물린다(§C-2). */
export function scheduleRowKey(item: Pick<CalendarItem, 'type' | 'name'>, index: number): string {
  return `sched-${index}-${item.type}-${item.name}`
}

/** px 이동량 → 하루 단위 정수 델타. 하루 격자로만 스냅한다(중간 가짜 정밀도 금지, §F-2). */
export function snapDeltaDays(pxDelta: number, pxPerDay: number): number {
  if (!Number.isFinite(pxPerDay) || pxPerDay <= 0) return 0
  return Math.round(pxDelta / pxPerDay)
}

/** 키보드 이동 델타: →/← ±1일, Shift+→/← ±7일. 그 외 키는 null(대상 아님, §F-2). */
export function keyboardDayStep(key: string, shift: boolean): number | null {
  const mag = shift ? 7 : 1
  if (key === 'ArrowRight') return mag
  if (key === 'ArrowLeft') return -mag
  return null
}

const WEEKDAY = ['일', '월', '화', '수', '목', '금', '토']

/** 심는 날을 옮긴 뒤 화면 읽기 프로그램에 한 번 알릴 글 — 좌표가 아니라 날짜로('이앙 5월 20일(수)로 옮김'). */
export function plantingMovedMessage(name: string, iso: string): string {
  const d = parseIsoDate(iso)
  return `${name || '심는 날'} ${d.getMonth() + 1}월 ${d.getDate()}일(${WEEKDAY[d.getDay()]})로 옮김`
}

// ── 문구(§F-4) — 두 번째 문장이 이 기능의 안전장치다. 절대 빼지 마라. ──────────────
export const GANTT_DRAG_CAPTION =
  '심는 날 단추(▣)를 잡고 좌우로 끌어 일정이 어떻게 움직이는지 볼 수 있습니다. 멈추면 그 자리에서 계산합니다. 이 화면은 어느 날이 좋은지 판단하지 않습니다.'
export const GANTT_DRAG_HINT = '단추를 잡고 좌우로 끌거나 ←/→ 키로 심는 날을 옮길 수 있습니다'
