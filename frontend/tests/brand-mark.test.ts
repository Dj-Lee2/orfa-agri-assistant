import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

// 브랜드 마크(2026-10-05 확정 15번 '네 칸 글자 블록') 계약.
// jsdom 미설치라 소스 구조·파일 존재로 덮는다.

const ROOT = join(__dirname, '..')
const markSrc = readFileSync(join(ROOT, 'src', 'components', 'system', 'BrandMark.tsx'), 'utf-8')
const sidebarSrc = readFileSync(join(ROOT, 'src', 'components', 'layout', 'Sidebar.tsx'), 'utf-8')
const indexHtml = readFileSync(join(ROOT, 'index.html'), 'utf-8')
const manifest = JSON.parse(readFileSync(join(ROOT, 'public', 'manifest.webmanifest'), 'utf-8'))
const css = readFileSync(join(ROOT, 'src', 'index.css'), 'utf-8')

describe('브랜드 마크 — 네 칸 글자 블록', () => {
  it('타일 넷(O·R·F·A)이고 A 만 겨자(accent)다', () => {
    expect(markSrc).toMatch(/\{ ch: 'O'[^}]*accent: false \}/)
    expect(markSrc).toMatch(/\{ ch: 'R'[^}]*accent: false \}/)
    expect(markSrc).toMatch(/\{ ch: 'F'[^}]*accent: false \}/)
    expect(markSrc).toMatch(/\{ ch: 'A'[^}]*accent: true \}/)
  })
  it('색은 로고 전용 토큰만 쓴다(사이드바 다크 테마가 --orfa-ink 를 덮어써도 로고가 안 바뀌게)', () => {
    expect(markSrc).toContain("var(--orfa-logo-navy)")
    expect(markSrc).toContain("var(--orfa-logo-ink)")
    expect(markSrc).toContain("var(--orfa-logo-mustard)")
    expect(markSrc).toContain("var(--orfa-logo-white)")
    expect(markSrc).not.toMatch(/var\(--orfa-ink\)/)
    for (const name of ['--orfa-logo-navy', '--orfa-logo-ink', '--orfa-logo-mustard', '--orfa-logo-white']) {
      expect(css).toMatch(new RegExp(`^\\s*${name}:\\s*#[0-9a-f]{6};`, 'm'))
    }
    // 로고 토큰 값은 브랜드 토큰 값과 같다
    const val = (n: string) => css.match(new RegExp(`^\\s*${n}:\\s*(#[0-9a-f]{6});`, 'm'))![1]
    expect(val('--orfa-logo-navy')).toBe(val('--orfa-brand'))
    expect(val('--orfa-logo-ink')).toBe(val('--orfa-ink'))
    expect(val('--orfa-logo-mustard')).toBe(val('--orfa-mustard'))
  })
  it('글자는 글꼴이 아니라 path 로 그린다(어디서나 같게)', () => {
    expect(markSrc).not.toMatch(/<text/)
    expect(markSrc).toMatch(/<path d=\{GLYPH\[c\.ch\]\}/)
  })
  it('사이드바 머리는 흰 바탕 마크를 쓴다(남색 위에서 윤곽이 살게) — 옛 새싹 아이콘 없음', () => {
    expect(sidebarSrc).toMatch(/<BrandMark size=\{32\} background="white" \/>/)
    // 사이드바 단추 기본 규칙 [&_svg]:size-4 가 마크를 16px 로 줄인다 — 브랜드 칸에서 32px 로 되돌려야 한다
    expect(sidebarSrc).toMatch(/className="orfa-sidebar-brand \[&_svg\]:size-8"/)
    expect(sidebarSrc).not.toMatch(/<Sprout className="size-4" \/>/)
  })
})

describe('파비콘·앱 아이콘·링크 미리보기', () => {
  it('아이콘 파일이 모두 있고 크기가 맞다', () => {
    const png = (p: string) => {
      const b = readFileSync(join(ROOT, 'public', p))
      return [b.readUInt32BE(16), b.readUInt32BE(20)]
    }
    expect(png('logo.png')).toEqual([512, 512])
    expect(png('favicon-192.png')).toEqual([192, 192])
    expect(png('favicon.png')).toEqual([48, 48])
    const ico = readFileSync(join(ROOT, 'public', 'favicon.ico'))
    expect(ico.readUInt16LE(2)).toBe(1) // ICO
    expect(ico.readUInt16LE(4)).toBe(3) // 16·32·48
    expect(statSync(join(ROOT, 'public', 'favicon.svg')).size).toBeGreaterThan(100)
    for (const f of ['orfa-mark.svg', 'orfa-mark-nobg.svg', 'orfa-mark-tiny.svg', 'orfa-lockup.svg', 'orfa-lockup-dark.svg']) {
      expect(statSync(join(ROOT, 'public', 'brand', f)).size).toBeGreaterThan(100)
    }
  })
  it('index.html 이 svg 아이콘을 쓰고 og:image 캐시 값이 바뀌었으며 theme-color 가 화면 바탕색이다', () => {
    expect(indexHtml).toMatch(/<link rel="icon" type="image\/svg\+xml" href="\/favicon\.svg" \/>/)
    expect(indexHtml).toMatch(/og:image" content="https:\/\/www\.orfa\.shop\/logo\.png\?v=20261005"/)
    expect(indexHtml).toMatch(/<meta name="theme-color" content="#f3f5f9" \/>/)
    expect(manifest.theme_color).toBe('#f3f5f9')
    // 설치 앱 시작 화면 = 첫 그림 바탕(#orfa-boot)과 같은 색 — 흰색→회색 번쩍임 없게
    expect(manifest.background_color).toBe('#f3f5f9')
  })
})
