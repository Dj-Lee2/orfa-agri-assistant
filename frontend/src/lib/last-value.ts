/**
 * 지난번 서버 값을 이 기기에 남겨 두고 다음 첫 그림에 먼저 쓴다(받으면 곧 새 값으로 바뀜).
 * 새로고침마다 목록·알약이 빈 채로 그려졌다가 끼어들며 화면이 밀리던 것을 막는다(2026-11 강력 새로고침 전수 조사).
 * 공개 자료(작물 목록·캘린더 작물)만 담는다 — 개인 자료는 넣지 않는다.
 */
const PREFIX = 'orfa.last.'

export function readLastValue<T>(key: string, isValid: (value: unknown) => value is T): T | undefined {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(PREFIX + key) || 'null')
    return isValid(parsed) ? parsed : undefined
  } catch {
    return undefined
  }
}

export function writeLastValue(key: string, value: unknown) {
  try {
    window.localStorage.setItem(PREFIX + key, JSON.stringify(value))
  } catch { /* 저장 못 하면 다음에도 늦게 그려질 뿐 */ }
}
