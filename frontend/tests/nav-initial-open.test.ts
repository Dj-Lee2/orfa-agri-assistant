import { describe, expect, test } from 'vitest'
import { NAV_SECTIONS, initialOpenSections } from '../src/components/layout/nav-items.ts'

describe('사이드바 처음 펼침', () => {
  test("채팅 첫 화면에서는 '재배 판단'·'계획·기록'만 펼친다", () => {
    expect([...initialOpenSections(NAV_SECTIONS)]).toEqual(['farm', 'records'])
  })

  test('지금 화면이 든 묶음은 접는 묶음이어도 펼친다', () => {
    expect([...initialOpenSections(NAV_SECTIONS, 'library')]).toEqual(['farm', 'records', 'library'])
    expect([...initialOpenSections(NAV_SECTIONS, 'farm')]).toEqual(['farm', 'records'])
  })

  test('처음 보이는 메뉴 줄은 묶음 이름 4 + 펼친 항목 6 = 10줄(모두 펼치면 18줄)', () => {
    const open = initialOpenSections(NAV_SECTIONS)
    const rows = NAV_SECTIONS.reduce((sum, section) => sum + 1 + (open.has(section.id) ? section.items.length : 0), 0)
    expect(rows).toBe(10)
    expect(NAV_SECTIONS.reduce((sum, section) => sum + 1 + section.items.length, 0)).toBe(18)
  })
})
