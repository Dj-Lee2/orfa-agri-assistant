import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const source = readFileSync(new URL('../src/components/markdown-text.tsx', import.meta.url), 'utf8')

const sourcesPanel = readFileSync(
  new URL('../src/components/chat-thread/answer-sources.tsx', import.meta.url),
  'utf8',
)

test('citation badge tooltip supports hover, keyboard focus, and tap', () => {
  assert.match(source, /useId/)
  // 말풍선은 Base UI Tooltip(마우스로 말풍선까지 옮겨도 유지·Esc·뒤집기·portal) — 여닫힘은 onOpenChange가 맡는다.
  assert.match(source, /<TooltipPrimitive\.Root open=\{open\} onOpenChange=\{handleOpenChange\}>/)
  // 탭으로 연 말풍선은 터치를 떼며 생기는 '떠남'으로 닫지 않는다
  assert.match(source, /pressedByTouchRef\.current && details\.reason === 'trigger-hover'\) return;/)
  assert.match(source, /closeOnClick=\{false\}/)
  assert.match(source, /<TooltipPrimitive\.Portal>/)
  assert.match(source, /collisionPadding=\{8\}/)
  // 원문이 없는 배지는 탭·클릭하면 말풍선을 연다
  assert.match(source, /if \(!sourceUrl\) \{\s*setShow\(true\);/)
  assert.doesNotMatch(source, /onMouseLeave=\{\(\) => setShow\(false\)\}/)
  assert.match(source, /aria-describedby=\{open \? tooltipId : undefined\}/)
  assert.match(source, /role="tooltip"/)
  assert.match(source, /aria-disabled=\{!sourceUrl\}/)
  assert.doesNotMatch(source, /^\s+disabled=\{!sourceUrl\}/m)
})

test('renderWithCitations recurses into inline elements and applies to tables and blockquotes', () => {
  assert.match(source, /isValidElement/)
  assert.match(source, /cloneElement\(children, undefined, renderWithCitations\(children\.props\.children\)\)/)
  assert.match(source, /<Fragment key=\{i\}>\{renderWithCitations\(child\)\}<\/Fragment>/)
  assert.match(source, /blockquote:[\s\S]*?renderWithCitations\(children\)/)
  assert.match(source, /th:[\s\S]*?renderWithCitations\(children\)/)
  assert.match(source, /td:[\s\S]*?renderWithCitations\(children\)/)
})

test('answer sources disclosure shows total count and allows expanding past 5 sources', () => {
  assert.match(sourcesPanel, /const INITIAL_VISIBLE_SOURCES = 5/)
  assert.match(sourcesPanel, /const visibleSources = showAll \? sources : sources\.slice\(0, INITIAL_VISIBLE_SOURCES\)/)
  assert.match(sourcesPanel, /\{sources\.length\}건/)
  assert.match(sourcesPanel, /외 \$\{hiddenCount\}건 더 보기/)
})
