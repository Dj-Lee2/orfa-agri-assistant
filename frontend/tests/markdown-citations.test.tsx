import { describe, expect, test } from 'vitest'
import { createElement, isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { unstable_memoizeMarkdownComponents as memoizeMarkdownComponents } from '@assistant-ui/react-markdown'
import { markdownTagName, skipsCitations } from '../src/lib/markdown-citations.ts'

// 답변 화면과 같은 방식(components로 a·code를 바꾸고 memoize)으로 만든 문단 자식 요소를 받아 본다
function paragraphChildren(markdown: string): ReactElement[] {
  const seen: ReactElement[] = []
  const components = memoizeMarkdownComponents({
    a: (props: object) => createElement('a', props),
    code: (props: object) => createElement('code', props),
    p: ({ children }: { children?: ReactNode }) => {
      for (const child of Array.isArray(children) ? children : [children]) if (isValidElement(child)) seen.push(child)
      return createElement('p', null, children)
    },
  })
  renderToStaticMarkup(createElement(ReactMarkdown, { components }, markdown))
  return seen
}

describe('인용 배지를 넣지 않을 자리', () => {
  test('부품으로 바꾼 링크·코드도 원래 태그로 알아본다(링크 안 [2]·코드 arr[1]은 배지로 안 바꿈)', () => {
    const els = paragraphChildren('본문 [링크 [2]](https://example.kr) 와 `arr[1]` 그리고 **굵게 [3]**')
    expect(els.map(markdownTagName)).toEqual(['a', 'code', 'strong'])
    expect(els.map(skipsCitations)).toEqual([true, true, false])
  })
})
