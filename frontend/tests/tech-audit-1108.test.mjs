import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

// 2026-11 기술 점검(Impeccable audit)에서 고친 것 — 다시 깨지지 않게 소스 계약으로 묶는다.
const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('기능 화면은 채팅 청크를 첫 로딩에 받지 않는다', () => {
  const vite = readFileSync(new URL('../vite.config.ts', import.meta.url), 'utf8')
  // zustand는 공용 UI 그룹이 먼저 가져간다 — assistant 그룹에 끌려가면 첫 화면이 채팅 청크를 미리 받는다
  expect(vite).toMatch(/name: 'orfa-ui', test: [^\n]*zustand/)
})

test('휴대폰 누름 칸 44px — 출처 펼치기·유효 공시만·이 시기 작업 불러오기', () => {
  expect(read('components/system/SourceNote.tsx')).toMatch(/<summary className="[^"]*max-md:min-h-11/)
  expect(read('components/dashboard/MaterialsPage.tsx')).toMatch(/max-md:min-h-11">\s*<input type="checkbox" checked=\{validOnly\}/)
  expect(read('components/dashboard/FarmDiaryPage.tsx')).toMatch(/max-md:min-h-11[^"]*">\s*이 시기 작업 불러오기/)
})

test('데스크톱 사이드바는 이름 있는 aside 한 구역', () => {
  const sidebar = read('components/ui/sidebar.tsx')
  expect(sidebar).toMatch(/<aside\s+className="group peer hidden/)
  expect(sidebar).toMatch(/aria-label=\{ariaLabel\}/)
})

test("'/' 키는 지금 화면의 검색칸으로", () => {
  const layout = read('components/layout/Layout.tsx')
  expect(layout).toMatch(/useSearchShortcut\(\)/)
  expect(layout).toMatch(/event\.key !== '\/'/)
})

test('검출기 지적 — 출처 카드 왼쪽 색 띠·튕기는 움직임 없음, 배지에 남색 밖 색 없음', () => {
  const css = read('index.css')
  expect(css).not.toMatch(/\.orfa-sources-item\[data-kind\]\s*\{\s*border-left-width/)
  expect(css).not.toMatch(/cubic-bezier\(0\.3, 1\.6/)
  expect(css).not.toMatch(/rgba\(22, 163, 74/)
})

test('간트 — 심는 날 점선은 작업 이름표 밑에 깐다', () => {
  const timeline = read('components/dashboard/calendar/CalendarTimeline.tsx')
  expect(timeline.indexOf('심는 날 알약 → 띠 눈금 점선')).toBeGreaterThan(0)
  expect(timeline.indexOf('심는 날 알약 → 띠 눈금 점선')).toBeLessThan(timeline.indexOf('작업 핀(심는 날 제외)'))
})

test('논문 한 건 — DOI는 서지 줄 끝, 쪽수 단위 겹침 없음', () => {
  const research = read('components/dashboard/ResearchPage.tsx')
  expect(research).toMatch(/line-clamp-1 break-words text-body text-subtle/)
  expect(research).toMatch(/\^\\s\*pp\?\\\./)
  expect(research).toMatch(/doi\\\.org/)
})

test("사이드바 기능 묶음은 처음에 '찾아보기'·'다른 사이트'만 접는다(2026-11-16 형님 결정 — 대화 기록이 화면 안에)", () => {
  const sidebar = read('components/layout/Sidebar.tsx')
  expect(sidebar).toMatch(/useState<ReadonlySet<string>>\(\(\) => initialOpenSections\(sections, currentSection\)\)/)
  const nav = read('components/layout/nav-items.ts')
  expect([...nav.matchAll(/id: '(\w+)',\n\s+label: '[^']+',\n\s+icon: \w+,\n\s+startCollapsed: true/g)].map((m) => m[1])).toEqual(['library', 'market'])
  expect(sidebar).toMatch(/<SidebarGroupLabel>상담<\/SidebarGroupLabel>/)
  expect(sidebar).toMatch(/<SidebarGroupLabel>기능<\/SidebarGroupLabel>/)
})

test('사이트 안내는 본문 위 띠, 사이드바 바닥은 필지 등록(2026-11)', () => {
  const layout = read('components/layout/Layout.tsx')
  const sidebar = read('components/layout/Sidebar.tsx')
  expect(layout).toMatch(/<InfoDialog\s+trigger=/)
  expect(layout).toMatch(/<InfoDialog \/>/)
  expect(sidebar).not.toMatch(/InfoDialog/)
  // 바닥 '필지 등록' → 등록한 필지 목록(/farm), 새 필지는 그 목록의 단추가 토양 검정 리 찾기를 연다
  expect(sidebar).toMatch(/navigate\('\/farm'\)/)
  expect(read('components/parcels/ParcelListPage.tsx')).toMatch(/navigate\('\/soil', \{ state: \{ addParcel: true \} \}\)/)
  expect(read('components/dashboard/SoilPage.tsx')).toMatch(/useState\(addParcel\)/)
})
