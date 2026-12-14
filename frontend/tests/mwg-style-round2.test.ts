import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

// Modern Web Guidance 2차(전역 스타일) 계약 — docs/DESIGN.md §4·§5
const root = new URL('../', import.meta.url).pathname
const src = join(root, 'src')
const styles = readFileSync(join(src, 'index.css'), 'utf8')
const read = (rel: string) => readFileSync(join(src, rel), 'utf8')

function lum(h: string) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

test('키보드 초점 표시는 --ring(#4a5f94) 하나 — 바탕·카드 위 3:1 이상', () => {
  assert.match(styles, /--ring: #4a5f94;/)
  assert.ok(contrast('#4a5f94', '#ffffff') >= 3 && contrast('#4a5f94', '#f3f5f9') >= 3)
  assert.match(styles, /@apply border-border outline-ring;/)
  assert.match(styles, /\.orfa-control:focus-visible \{[^}]*outline: 2px solid var\(--ring\);/)
  assert.match(styles, /\.orfa-check:focus-visible \{ outline: 2px solid var\(--ring\); outline-offset: 2px; \}/)
  assert.match(styles, /\.orfa-composer-surface:focus-within \{[^}]*border-color: var\(--ring\);/)
  for (const rel of ['components/layout/Layout.tsx', 'components/thread.tsx', 'components/chat-thread/composer-action.tsx', 'components/chat-thread/mobile-composer-options.tsx', 'components/common/EntitySearch.tsx', 'components/ui/button.tsx', 'components/ui/input.tsx']) {
    const s = read(rel)
    assert.doesNotMatch(s, /focus-visible:ring-\[var\(--orfa-line-strong\)\]/, rel)
    assert.doesNotMatch(s, /focus-visible:ring-(ring|\[var\(--orfa-brand\)\])\/\d+/, rel)
  }
  assert.match(read('components/dashboard/MaterialsPage.tsx'), /has-\[button:focus-visible\]:outline-ring/)
})

test('단추·입력칸 font: inherit는 @layer base 안 — 유틸이 이긴다', () => {
  const base = styles.slice(styles.indexOf('@layer base {'))
  const block = base.slice(0, base.indexOf('\n}\n'))
  assert.match(block, /button,\s*input,\s*textarea,\s*select \{\s*font: inherit;/)
  // 유틸이 먹게 되면서 드러난 18px·600 단추는 설계값(17px·500)으로 — 단추 굵기는 500(DESIGN §3)
  const research = read('components/dashboard/ResearchPage.tsx')
  assert.doesNotMatch(research, /text-\[(18px|1\.125rem)\] font-semibold/)
  assert.doesNotMatch(read('components/AppErrorBoundary.tsx'), /text-\[(18px|1\.125rem)\] font-semibold/)
  const outside = styles.replace(block, '')
  assert.doesNotMatch(outside, /^button,\s*input,\s*textarea,\s*select \{\s*font: inherit;/m)
})

test('입력칸 안내 글(placeholder)도 글자 기준 4.5:1 — 흰 칸·바탕 위', () => {
  const m = styles.match(/--orfa-placeholder: (#[0-9a-f]{6});/)
  assert.ok(m)
  assert.equal(m[1], '#66708a')
  assert.ok(contrast(m[1], '#ffffff') >= 4.5 && contrast(m[1], '#f3f5f9') >= 4.5)
})

test('스크롤 막대: 표준 scrollbar-color + 3:1 막대 + 고대비 + 옛 규칙은 @supports not 안', () => {
  assert.match(styles, /:root \{\s*--orfa-scrollbar-thumb: #808aa2;\s*scrollbar-color: var\(--orfa-scrollbar-thumb\) transparent;/)
  assert.ok(contrast('#808aa2', '#ffffff') >= 3 && contrast('#808aa2', '#f3f5f9') >= 3)
  assert.match(styles, /@media \(prefers-contrast: more\) \{\s*:root \{\s*--orfa-scrollbar-thumb: var\(--orfa-ink\);/)
  // ::-webkit-scrollbar 규칙은 모두 @supports not (scrollbar-color: auto) 블록 안(모바일 채팅 숨김만 예외)
  const outside = styles.replace(/@supports not \(scrollbar-color: auto\) \{[\s\S]*?\n\}\n/g, '')
  const legacy = [...outside.matchAll(/^\s*([^{}\n]*::-webkit-scrollbar[^{}\n]*)\{/gm)].map((m) => m[1].trim())
  assert.deepEqual(legacy, ['.orfa-chat-surface::-webkit-scrollbar'])
  assert.doesNotMatch(styles, /%23626958/)
})

test('여러 줄 제목은 text-wrap: balance(@layer base — 유틸로 바꿀 수 있게)', () => {
  const base = styles.slice(styles.indexOf('@layer base {'))
  const block = base.slice(0, base.indexOf('\n}\n'))
  assert.match(block, /h1,\s*h2,\s*h3,\s*\[data-slot="dialog-title"\] \{\s*text-wrap: balance;/)
})

test('연구자료 서지 격자는 결과 줄 폭(@container)으로 — 창 폭 900px 규칙 없음', () => {
  assert.match(read('components/dashboard/ResearchPage.tsx'), /<article className="@container min-w-0">/)
  assert.match(styles, /@container \(min-width: 30rem\) \{\s*\.orfa-research-detail-row \{/)
  assert.match(styles, /@container \(min-width: 50rem\) \{\s*\.orfa-research-meta \{\s*grid-template-columns: repeat\(6, minmax\(0, 1fr\)\);/)
  assert.doesNotMatch(styles, /@media \(min-width: 900px\)/)
  const media640 = styles.slice(styles.indexOf('@media (min-width: 640px) {\n  .orfa-research-search-row'))
  assert.doesNotMatch(media640.slice(0, media640.indexOf('\n}\n')), /orfa-research-detail-row/)
})

test('글자 크기는 rem — 기본 글자 크기를 키우면 같이 커진다(text-scale)', () => {
  assert.match(readFileSync(join(root, 'index.html'), 'utf8'), /<meta name="text-scale" content="scale" \/>/)
  // index.css의 font-size 선언에 px 없음(휴대폰 입력칸 확대 막기 max(16px, 1rem)만 예외)
  const pxFont = styles.split('\n').filter((l) => /(font-size|-size)\s*:[^;]*\d+px/.test(l) && !/background-size|max\(16px, 1rem\)/.test(l))
  assert.deepEqual(pxFont, [])
  assert.doesNotMatch(styles, /^\s*(html|:root)\s*\{[^}]*(?<![-\w])font-size\s*:/m)
  // tsx: text-[Npx] 대신 rem — 예외 없음(사이드바·사이트 안내도 옮김)
  const pending = new Set<string>()
  const offenders: string[] = []
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name)
      if (statSync(p).isDirectory()) walk(p)
      else if (/\.tsx?$/.test(name) && !pending.has(p.slice(src.length + 1)) && /text-\[\d+px\]/.test(readFileSync(p, 'utf8'))) offenders.push(p.slice(src.length + 1))
    }
  }
  walk(src)
  assert.deepEqual(offenders, [])
})
