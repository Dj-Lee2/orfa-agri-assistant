import { describe, expect, it } from 'vitest'
import { isCommitEnter, isImeComposingKey } from './ime'

const ev = (key: string, keyCode: number, isComposing?: boolean) => ({ key, keyCode, nativeEvent: { isComposing } })

describe('한글 입력기 Enter 구분', () => {
  it('보통 Enter는 확정 Enter다', () => {
    expect(isCommitEnter(ev('Enter', 13, false))).toBe(true)
  })
  it('조합 중 Enter(Chrome·Firefox: isComposing)는 저장·전송하지 않는다', () => {
    expect(isImeComposingKey(ev('Enter', 229, true))).toBe(true)
    expect(isCommitEnter(ev('Enter', 229, true))).toBe(false)
  })
  it('Safari 확정 Enter(isComposing=false, keyCode 229)도 막는다', () => {
    expect(isCommitEnter(ev('Enter', 229, false))).toBe(false)
  })
  it('Enter가 아니면 확정 Enter가 아니다', () => {
    expect(isCommitEnter(ev('a', 65, false))).toBe(false)
  })
})
