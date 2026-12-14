/** 채팅 요청 실패를 사람이 읽는 말로 — 상태 번호(예: '서버 오류: 403')는 보이지 않는다(DESIGN §오류: 원인 범주 + 다시 시도). */
export function chatHttpErrorMessage(status: number): string {
  if (status === 401 || status === 403) return '접속 확인이 끝나지 않았습니다. 화면을 새로 고친 뒤 다시 보내 주세요.'
  if (status === 429) return '지금 질문이 많아 잠시 쉬어야 합니다. 1분쯤 뒤 아래 \'다시 생성\'을 눌러 주세요.'
  if (status === 400 || status === 413 || status === 422) return '질문을 처리하지 못했습니다. 질문을 조금 짧게 고쳐 다시 보내 주세요.'
  return '서버에 잠시 문제가 있습니다. 잠시 뒤 아래 \'다시 생성\'을 눌러 주세요.'
}
