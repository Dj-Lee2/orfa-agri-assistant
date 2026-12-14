// 강력 새로고침 때 화면이 잠깐 다르게 보이던 곳(2026-11 전수 조사)이 다시 생기지 않게 지키는 시험.
import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../src/api/chat', () => ({
  fetchConversations: vi.fn(async () => [{ id: 'c1', title: '고추 탄저병', pinned: false, updated_at: '2026-11-12T00:00:00Z' }]),
  fetchMessages: vi.fn(),
  deleteConversation: vi.fn(),
  updateConversation: vi.fn(),
  getChatHistoryErrorMessage: () => '기록 조회 실패',
  getConversationActionErrorMessage: () => '실패',
}))

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

beforeEach(() => {
  const data = new Map<string, string>()
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, String(value)),
    removeItem: (key: string) => void data.delete(key),
    clear: () => data.clear(),
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('사이드바 대화 기록', () => {
  it('이 탭의 사본이 있으면 서버 답 전에 바로 목록을 그린다', async () => {
    sessionStorage.setItem('orfa_conversations_cache', JSON.stringify([{ id: 'a', title: '지난 대화', pinned: false }]))
    const { useChatStore } = await import('../src/stores/chatStore')
    expect(useChatStore.getState().historyReady).toBe(true)
    expect(useChatStore.getState().conversations.map((c) => c.title)).toEqual(['지난 대화'])
  })

  it('사본이 없으면 받기 전까지 준비 안 됨, 받은 뒤 사본을 남긴다', async () => {
    const { useChatStore } = await import('../src/stores/chatStore')
    expect(useChatStore.getState().historyReady).toBe(false)
    await useChatStore.getState().loadConversations()
    expect(useChatStore.getState().historyReady).toBe(true)
    expect(JSON.parse(sessionStorage.getItem('orfa_conversations_cache') || '[]')[0].title).toBe('고추 탄저병')
  })

  it('목록을 받기 전에는 빈 상태 문구를 그리지 않는다', () => {
    const sidebar = read('src/components/layout/Sidebar.tsx')
    expect(sidebar).toMatch(/!historyReady && !hasSearchQuery \? null :/)
  })
})

describe('채팅 화면', () => {
  it('열려 있던 대화를 다시 불러오는 동안 새 채팅 화면을 그리지 않는다', () => {
    const page = read('src/components/chat/ChatPage.tsx')
    expect(page).toMatch(/readSavedConversationId\(\)/)
    expect(page).toMatch(/if \(restoring\) \{/)
  })
})

describe('지금 주소의 화면 조각 미리 받기', () => {
  it('App.tsx의 지연 로드 화면 라우트가 모두 미리 받기 표에 있다', () => {
    const app = read('src/App.tsx')
    const config = read('vi' + 'te.config.ts')
    const pages = read('src/app-pages.ts')
    const imports = new Map<string, string>()
    for (const m of pages.matchAll(/export const (\w+) = lazyPage\(\(\) => import\('\.\/([^']+)'\)\)/g)) imports.set(m[1], m[2])
    const routes = [...app.matchAll(/<Route path="([^"]+)" element=\{<Suspense fallback=\{[^}]*\}><(\w+) \/><\/Suspense>\} \/>/g)]
      .filter(([, path]) => path !== '*' && path !== '/__ui')
    expect(routes.length).toBeGreaterThan(10)
    for (const [, path, component] of routes) {
      const key = path.includes(':') ? path.replace(/\/:.*$/, '/*') : path
      expect(config, `${path} → ${component}`).toContain(`'${key}': 'src/${imports.get(component)}.tsx'`)
      expect(pages, `${path} → ${component}`).toContain(`'${key}': ${component},`)
    }
  })
})

describe('저장값·지난 값으로 첫 그림 (2회차)', () => {
  it('영농 일지는 저장된 기록으로 첫 그림을 그린다', () => {
    expect(read('src/components/dashboard/FarmDiaryPage.tsx')).toMatch(/useState<FarmDiaryRecord\[\]>\(\(\) => \{/)
  })
  it('작물·병해충 알약 목록은 지난 값으로 시작한다', () => {
    expect(read('src/components/common/EntitySearch.tsx')).toMatch(/useState<string\[\]>\(\(\) => readLastValue\(categoriesKey/)
  })
  it('작기 캘린더: 작물 목록 지난 값, 첫 계산 바로, 지역이 정해진 채 열면 안내 상자 없음', () => {
    const page = read('src/components/dashboard/calendar/CalendarPage.tsx')
    expect(page).toMatch(/useState<CalendarCropsResponse \| null \| undefined>\(\(\) => peekCalendarCrops\(\)\)/)
    expect(page).toMatch(/fromDrag \|\| firstRun \? 0 : 300/)
    expect(page).toMatch(/const modeNoticeSeen = useRef\(Boolean\(region\?\.code\)\)/)
  })
  it('짧은 로딩 표시는 늦을 때만', () => {
    expect(read('src/components/common/LoadingSpinner.tsx')).toContain('orfa-late-reveal')
    expect(read('src/components/system/States.tsx')).toContain('orfa-late-show')
    expect(read('src/components/dashboard/SoilPage.tsx')).toContain('orfa-late-show')
  })
})
