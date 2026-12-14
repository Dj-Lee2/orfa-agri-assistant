/**
 * 한글·일본어·중국어 입력기(IME)가 글자를 아직 조합 중일 때 누른 Enter인지.
 *
 * 입력기에서는 Enter가 '조합 확정' 키라서, 그 keydown에서 바로 저장·선택·전송하면
 * 마지막 글자가 덜 들어간 채로 처리된다(예: '비룟' 상태에서 이름 저장).
 * - `isComposing`: Chrome·Edge·Firefox가 조합 중 keydown에 true로 준다.
 * - `keyCode === 229`: Safari(아이폰 포함)는 compositionend를 먼저 보내 isComposing이 false가 되지만,
 *   확정 Enter의 keyCode는 229(VK_PROCESSKEY)로 남는다 — 두 가지를 함께 본다.
 * 출처: Chrome Modern Web Guidance `ime-safe-enter-submit`(CC BY 4.0).
 */
export function isImeComposingKey(event: { key: string; keyCode: number; nativeEvent: { isComposing?: boolean } }): boolean {
  return event.nativeEvent.isComposing === true || event.keyCode === 229
}

/** 조합 확정이 아닌 진짜 Enter(전송·저장·선택에 써도 되는 Enter)인지 */
export function isCommitEnter(event: { key: string; keyCode: number; nativeEvent: { isComposing?: boolean } }): boolean {
  return event.key === 'Enter' && !isImeComposingKey(event)
}
