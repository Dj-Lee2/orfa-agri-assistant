// 답변 마크다운에서 [N] 인용 배지를 넣지 않을 자리 — 링크(안에 단추가 들어가면 잘못된 구조)·코드(arr[1] 같은 글).
// react-markdown은 components로 바꾼 태그(a·code)를 함수 부품으로 만들므로 element.type이 문자열이 아니다 →
// 원래 마크다운 태그는 props.node.tagName으로 읽는다.
import type { ReactElement } from 'react'

export const CITATION_SKIP_TAGS = new Set(['code', 'pre', 'a'])

export function markdownTagName(element: ReactElement): string | undefined {
  if (typeof element.type === 'string') return element.type
  return (element.props as { node?: { tagName?: string } } | null)?.node?.tagName
}

export const skipsCitations = (element: ReactElement) => {
  const tag = markdownTagName(element)
  return tag != null && CITATION_SKIP_TAGS.has(tag)
}
