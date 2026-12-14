import { readFileSync } from 'node:fs'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { describe, expect, test } from 'vitest'
import { markdownComponents } from '../src/components/markdown-text.tsx'
import {
  COPY_FAILURE_MESSAGE,
  COPY_SUCCESS_MESSAGE,
  nextCopyAnnouncement,
  writeClipboardText,
} from '../src/components/chat-thread/use-copy-feedback.ts'
import { nextToolbarIndex } from '../src/components/chat-thread/toolbar-focus.ts'
import { getSourceUrl, isSafeSourceUrl } from '../src/lib/source-utils.ts'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')
const renderAnswer = (markdown: string) =>
  renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm], components: markdownComponents }, markdown))

describe('답변 마크다운', () => {
  test('표는 키보드로도 가로로 밀 수 있는 이름 붙은 영역에 싸인다', () => {
    const html = renderAnswer('| 비료 | 성분 | 양 | 시용 시기 |\n| --- | --- | --- | --- |\n| 유박 | 질소 4% | 100kg | 밑거름 |')
    expect(html).toMatch(/^<div role="region" tabindex="0" aria-label="표" class="[^"]*overflow-x-auto[^"]*"><table class="aui-md-table/)
    expect(html).not.toMatch(/<table[^>]*overflow-y-auto/)
    expect(html).toContain('시용 시기')
  })

  test('답변 속 외부 그림은 불러오지 않고 대체 글만 보여 준다', () => {
    const html = renderAnswer('앞 ![고추 탄저병 사진](https://evil.example/leak.png?q=질문) 뒤 ![](https://evil.example/x.png)')
    expect(html).not.toContain('<img')
    expect(html).not.toContain('evil.example')
    expect(html).toContain('<span class="aui-md-img-alt">고추 탄저병 사진</span>')
  })

  test('답변 속 제목은 한 단계 내려(h1→h2) 화면 제목 h1과 겹치지 않고 겉모양 클래스는 그대로', () => {
    const html = renderAnswer('# 큰 제목\n\n## 중간\n\n##### 다섯\n\n###### 여섯')
    expect(html).not.toContain('<h1')
    expect(html).toMatch(/<h2 class="aui-md-h1 [^"]*">큰 제목<\/h2>/)
    expect(html).toMatch(/<h3 class="aui-md-h2 [^"]*">중간<\/h3>/)
    expect(html).toMatch(/<h6 class="aui-md-h5 [^"]*">다섯<\/h6>/)
    expect(html).toMatch(/<h6 class="aui-md-h6 [^"]*">여섯<\/h6>/)
  })
})

describe('복사 알림', () => {
  test('성공·실패 문구, 같은 결과가 이어지면 글자가 달라지게(다시 읽히게)', () => {
    expect(nextCopyAnnouncement('', true)).toBe(COPY_SUCCESS_MESSAGE)
    expect(nextCopyAnnouncement(COPY_SUCCESS_MESSAGE, true)).toBe(`${COPY_SUCCESS_MESSAGE}\u00A0`)
    expect(nextCopyAnnouncement(COPY_SUCCESS_MESSAGE, false)).toBe(COPY_FAILURE_MESSAGE)
  })

  test('클립보드가 없거나 거절하면 실패로 돌려준다', async () => {
    expect(await writeClipboardText('x', null)).toBe(false)
    expect(await writeClipboardText('x', { writeText: () => Promise.reject(new Error('denied')) })).toBe(false)
    let written = ''
    expect(await writeClipboardText('답변', { writeText: async (t: string) => { written = t } })).toBe(true)
    expect(written).toBe('답변')
  })

  test('답변·코드 복사 단추 옆에 늘 붙은 role=status 알림', () => {
    const answer = read('../src/components/chat-thread/assistant-message.tsx')
    const markdown = read('../src/components/markdown-text.tsx')
    expect(answer).toMatch(/aria-label="답변 복사"/)
    expect(answer).toMatch(/<span className="sr-only" role="status">\{copyMessage\}<\/span>/)
    expect(markdown).toMatch(/<span className="sr-only" role="status">\{message\}<\/span>/)
    expect(markdown).not.toMatch(/if \(!code \|\| isCopied\) return/)
  })
})

describe('답변 도구 막대', () => {
  test('좋아요·싫어요는 눌림 상태를, 막대는 toolbar 이름을 갖는다', () => {
    const answer = read('../src/components/chat-thread/assistant-message.tsx')
    expect(answer).toMatch(/aria-pressed=\{feedback === "positive"\}/)
    expect(answer).toMatch(/aria-pressed=\{feedback === "negative"\}/)
    expect(answer).toMatch(/role="toolbar"\s+aria-label="답변 도구"/)
    expect(answer).toMatch(/installToolbarFocus\(node\)/)
  })

  test('←/→는 끝에서 되돌아가고 Home/End는 처음·끝, 다른 키는 그대로 둔다', () => {
    expect(nextToolbarIndex('ArrowRight', 5, 6)).toBe(0)
    expect(nextToolbarIndex('ArrowLeft', 0, 6)).toBe(5)
    expect(nextToolbarIndex('ArrowLeft', 0, 6, true)).toBe(1)
    expect(nextToolbarIndex('Home', 3, 6)).toBe(0)
    expect(nextToolbarIndex('End', 0, 6)).toBe(5)
    expect(nextToolbarIndex('Tab', 0, 6)).toBeNull()
    expect(nextToolbarIndex('ArrowDown', 0, 6)).toBeNull()
  })
})

describe('채팅 화면 구조', () => {
  test('대화가 열리면 보이지 않는 h1, 입력창 높이만큼 scroll-padding-bottom', () => {
    const thread = read('../src/components/thread.tsx')
    expect(thread).toMatch(/<ChatScreenHeading \/>/)
    expect(thread).toMatch(/<h1 className="sr-only">/)
    expect(thread).toMatch(/scroll-padding-bottom/)
    expect(thread).toMatch(/<ThreadPrimitive\.ViewportFooter ref=\{footerScrollPadding\}/)
  })

  test('질문 고치기 입력칸 이름, 모바일 스위치는 제목으로 이름·설명으로 설명', () => {
    const user = read('../src/components/chat-thread/user-message.tsx')
    const options = read('../src/components/chat-thread/mobile-composer-options.tsx')
    expect(user).toMatch(/aria-label="질문 고치기"/)
    expect(options).toMatch(/aria-labelledby=\{advancedTitleId\}\s+aria-describedby=\{advancedDescId\}/)
    expect(options).toMatch(/aria-labelledby=\{voiceTitleId\}\s+aria-describedby=\{voiceDescId\}/)
    expect(options).not.toMatch(/aria-expanded/)
  })
})

describe('출처 주소', () => {
  test('http(s)·같은 사이트 주소만 열고 javascript:·data:는 막는다', () => {
    const web = (url: string) => getSourceUrl({ index: 1, label: '웹', kind: 'web', url } as Parameters<typeof getSourceUrl>[0])
    expect(web('https://example.kr/a')).toBe('https://example.kr/a')
    expect(web('javascript:alert(1)')).toBe('')
    expect(web(' data:text/html,<script>1</script>')).toBe('')
    expect(isSafeSourceUrl('/research?q=1')).toBe(true)
    expect(isSafeSourceUrl('http://[bad')).toBe(false)
  })
})
