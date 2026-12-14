import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { CONVERSATION_STATUS, isKeyboardActivation, neighborAfterRemoval } from '../src/components/layout/conversation-focus'
import { getCloseWatcher, isAndroidNavigator } from '../src/hooks/use-close-watcher'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('대화 기록 고정·삭제 뒤 초점(#25)', () => {
  test('지운 대화 다음 줄, 없으면 앞 줄, 둘 다 없으면 null', () => {
    expect(neighborAfterRemoval(['a', 'b', 'c'], 'b')).toBe('c')
    expect(neighborAfterRemoval(['a', 'b', 'c'], 'c')).toBe('b')
    expect(neighborAfterRemoval(['a'], 'a')).toBeNull()
    expect(neighborAfterRemoval(['a', 'b'], 'x')).toBeNull()
  })

  test('키보드(가상 클릭 detail 0)일 때만 초점을 옮긴다', () => {
    expect(isKeyboardActivation({ detail: 0 })).toBe(true)
    expect(isKeyboardActivation({ detail: 1 })).toBe(false)
  })

  test('사이드바: ⋯ 단추에 대화 id와 대화 이름, 알림 한 줄(role=status)', () => {
    const sidebar = read('src/components/layout/Sidebar.tsx')
    expect(sidebar).toMatch(/data-conv-id=\{conversation\.id\}/)
    expect(sidebar).toMatch(/aria-label=\{`\$\{title\} 대화 메뉴`\}/)
    expect(sidebar).toMatch(/<p role="status" className="sr-only">\{historyStatus\}<\/p>/)
    expect(sidebar).toContain('data-sidebar-new-chat')
    expect(Object.values(CONVERSATION_STATUS)).toEqual(['대화를 고정했습니다', '고정을 해제했습니다', '대화를 지웠습니다'])
  })
})

describe('안드로이드 뒤로 가기로 서랍·창 닫기(#22)', () => {
  class FakeWatcher {
    addEventListener() {}
    removeEventListener() {}
    destroy() {}
  }
  const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/131 Mobile' }
  const desktop = { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131', platform: 'Win32' }

  test('안드로이드에서만 CloseWatcher를 쓴다(PC Esc는 base-ui가 처리)', () => {
    expect(isAndroidNavigator(android)).toBe(true)
    expect(isAndroidNavigator({ userAgentData: { platform: 'Android' } })).toBe(true)
    expect(isAndroidNavigator(desktop)).toBe(false)
    expect(getCloseWatcher({ navigator: android, CloseWatcher: FakeWatcher } as never)).toBe(FakeWatcher)
    expect(getCloseWatcher({ navigator: desktop, CloseWatcher: FakeWatcher } as never)).toBeNull()
    expect(getCloseWatcher({ navigator: android } as never)).toBeNull()
  })

  test('Dialog·Sheet·DropdownMenu 뿌리가 같은 훅을 쓴다(서랍 안 ⋯ 메뉴는 메뉴만 먼저 닫힘)', () => {
    expect(read('src/hooks/use-close-watcher.ts')).toMatch(/useCloseWatcher\(open, \(\) => innerActionsRef\.current\?\.close\(\)\)/)
    for (const file of ['dialog', 'sheet', 'dropdown-menu']) {
      expect(read(`src/components/ui/${file}.tsx`)).toMatch(/useBackGestureClose\(\{ open, defaultOpen, onOpenChange, actionsRef \}\)/)
    }
  })
})

describe('셸 작은 고침', () => {
  test('움직임 줄이기: 창·메뉴·서랍(#23)', () => {
    expect(read('src/components/ui/dialog.tsx')).toContain('zoom-out-95 motion-reduce:animate-none!')
    expect(read('src/components/ui/dropdown-menu.tsx').match(/zoom-out-95 motion-reduce:animate-none!/g)).toHaveLength(1)
    expect(read('src/components/ui/sheet.tsx')).toContain('motion-reduce:translate-none!')
  })

  test('사이드바 상태 쿠키를 쓰지 않는다 — localStorage만(#60)', () => {
    const ui = read('src/components/ui/sidebar.tsx')
    expect(ui).not.toMatch(/document\.cookie/)
    expect(ui).not.toMatch(/SIDEBAR_COOKIE/)
  })

  test('마우스를 올릴 수 없는 기기에서는 ⋯를 숨기지 않는다(#40)', () => {
    expect(read('src/components/ui/sidebar.tsx')).toContain('md:[@media(hover:hover)]:opacity-0')
  })

  test('기능 메뉴 길잡이 구역은 하나(#74)', () => {
    const menu = read('src/components/layout/BranchedMenu.tsx')
    expect(menu).not.toMatch(/<nav[\s>]/)
    expect(read('src/components/layout/Sidebar.tsx')).toMatch(/<nav className="orfa-sidebar-feature-nav" aria-label="ORFA 기능">/)
  })

  test("휴대폰 '메뉴 열기'가 서랍 열림·대상을 알린다(#31)", () => {
    const layout = read('src/components/layout/Layout.tsx')
    expect(layout).toMatch(/aria-expanded=\{openMobile\}/)
    expect(layout).toMatch(/aria-controls=\{MOBILE_SIDEBAR_ID\}/)
    expect(read('src/components/ui/sidebar.tsx')).toMatch(/id=\{MOBILE_SIDEBAR_ID\}/)
  })

  test('manifest id는 지금 설치본과 같은 /chat(#61), color-scheme meta(#53), dvh(#57)', () => {
    const manifest = JSON.parse(read('public/manifest.webmanifest'))
    expect(manifest.id).toBe('/chat')
    expect(manifest.start_url).toBe('/chat')
    expect(read('index.html')).toContain('<meta name="color-scheme" content="only light" />')
    expect(read('src/components/layout/InfoDialog.tsx')).toContain('max-h-[85dvh]')
    expect(read('src/components/parcels/parts.tsx')).toContain('max-h-[50dvh]')
  })
})
