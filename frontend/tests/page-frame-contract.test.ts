import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

// 2026-10-03 기능 화면 첫 화면 통일 — 사이드바에서 열리는 모든 화면이 같은 틀을 쓴다(docs/DESIGN.md §5 '화면 틀').
const read = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')

const FRAME_PAGES: Record<string, string> = {
  'components/dashboard/EnvMapPage.tsx': '농업 환경 지도',
  'components/dashboard/FertilizerPage.tsx': '비료 처방',
  'components/dashboard/CropPestPage.tsx': '작물·병해충',
  'components/dashboard/MaterialsPage.tsx': '유기농업자재',
  'components/dashboard/PestControlPage.tsx': '유기 방제 수단',
  'components/dashboard/calendar/CalendarPage.tsx': '작기 캘린더',
  'components/dashboard/FarmDiaryPage.tsx': '영농 일지',
  'components/dashboard/ResearchPage.tsx': '논문·연구자료',
}

test('every sidebar screen uses the shared page frame', () => {
  for (const [rel, title] of Object.entries(FRAME_PAGES)) {
    const src = read(rel)
    assert.match(src, new RegExp(`<PageFrame title="${title}"`), `${rel}: PageFrame`)
    // 화면마다 따로 만든 스크롤 상자·제목·흰 바탕을 다시 두지 않는다
    assert.doesNotMatch(src, /h-full overflow-y-auto/, `${rel}: own scroll box`)
    assert.doesNotMatch(src, /<PageHeader\b/, `${rel}: PageHeader directly`)
    assert.doesNotMatch(src, /<h1 className="(?!sr-only)/, `${rel}: visible h1`)
    // 출처 한 줄은 화면 맨 아래 — 작물·병해충은 공용 EntitySearch가 그린다
    const withSource = rel.endsWith('CropPestPage.tsx') ? read('components/common/EntitySearch.tsx') : src
    assert.match(withSource, /<SourceNote/, `${rel}: source line at the bottom`)
  }
  // 기상·토양은 오른쪽 내 농장 틀(같은 .orfa-ui 폭·여백) + 화면 읽기용 제목
  assert.match(read('components/dashboard/WeatherPage.tsx'), /<h1 className="sr-only">기상 조회<\/h1>/)
  assert.match(read('components/dashboard/SoilPage.tsx'), /<h1 className="sr-only">토양 검정<\/h1>/)
})

test('page title is for screen readers only — the sidebar shows where you are', () => {
  const header = read('components/system/PageHeader.tsx')
  assert.match(header, /<h1 className="sr-only">\{title\}<\/h1>/)
  assert.match(header, /export function PageFrame/)
  assert.match(header, /export function PageToolbar/)
})

test('list screens put the view switch left and search right in one toolbar', () => {
  for (const rel of ['components/dashboard/MaterialsPage.tsx', 'components/dashboard/pest-control/ThreePaneView.tsx', 'components/dashboard/pest-control/ListView.tsx', 'components/common/EntitySearch.tsx', 'components/dashboard/EnvMapPage.tsx']) {
    assert.match(read(rel), /<PageToolbar/, `${rel}: PageToolbar`)
  }
  // 작물·병해충 보기 전환은 도구 줄 왼쪽으로
  assert.match(read('components/dashboard/CropPestPage.tsx'), /toolbarStart=\{tabSwitch\}/)
})
