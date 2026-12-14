import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8')

const layout = readFileSync(new URL('../src/components/layout/Layout.tsx', import.meta.url), 'utf8')
const calendarRegion = readFileSync(new URL('../src/components/dashboard/calendar/CalendarRegionSelect.tsx', import.meta.url), 'utf8')
const hook = readFileSync(new URL('../src/lib/use-mobile-breakpoint.ts', import.meta.url), 'utf8')

test('layout uses the shared mobile breakpoint hook and region pickers need no viewport branch', () => {
  assert.match(hook, /MOBILE_BREAKPOINT_QUERY = '\(max-width: 767px\)'/)
  assert.match(hook, /matchMedia\(MOBILE_BREAKPOINT_QUERY\)/)
  // shadcn sidebar가 쓰는 훅 경로(@/hooks/use-mobile)도 같은 기준을 다시 내보낸다.
  assert.match(read('../src/hooks/use-mobile.ts'), /export \{ useIsMobile \} from '@\/lib\/use-mobile-breakpoint'/)
  // 휴대폰 판정은 sidebar 훅(useSidebar().isMobile)이 하고, PC 기억값 읽기는 휴대폰 폭에서도 false로 끊지 않는다
  // (끊으면 창을 넓히는 순간 PC 사이드바가 '접힘'으로 저장된다 — 2026-11 점검).
  assert.match(layout, /const \{ open, isMobile \} = useSidebar\(\)/)
  assert.doesNotMatch(layout, /if \(isMobileViewport\(\)\) return false/)
  // 지역 고르기는 기상과 같은 RegionListbox(휴대폰에서도 같은 모양)라 화면 폭 분기가 없다.
  assert.match(calendarRegion, /RegionListbox/)
  assert.doesNotMatch(layout, /window\.innerWidth/)
  assert.doesNotMatch(calendarRegion, /window\.innerWidth/)
})
