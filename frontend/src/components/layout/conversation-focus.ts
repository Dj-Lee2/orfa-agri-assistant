/**
 * 대화 기록 ⋯ 메뉴의 고정·삭제 뒤 초점과 알림.
 * 고정/고정 해제는 대화 줄이 '고정한 대화' ↔ '최근 대화' 묶음 사이를 옮겨 다시 그려지고, 삭제는 줄이 사라져서
 * 초점이 <body>로 떨어졌다. 키보드로 고른 경우 초점을 그 대화의 ⋯(고정) 또는 이웃 대화 줄(삭제)로 옮긴다.
 */

export const CONVERSATION_STATUS = {
  pinned: '대화를 고정했습니다',
  unpinned: '고정을 해제했습니다',
  deleted: '대화를 지웠습니다',
} as const

/** 지운 대화 다음 줄, 없으면 앞 줄. 둘 다 없으면 null('새 채팅'으로). */
export function neighborAfterRemoval(ids: readonly string[], removedId: string): string | null {
  const index = ids.indexOf(removedId)
  if (index < 0) return null
  return ids[index + 1] ?? ids[index - 1] ?? null
}

/** 메뉴 항목을 누른 방식이 키보드(또는 화면 읽기 프로그램의 가상 클릭)인지 — 이때만 초점을 옮겨 마우스 사용자의 화면은 그대로 둔다. */
export function isKeyboardActivation(event: { detail: number }): boolean {
  return event.detail === 0
}
