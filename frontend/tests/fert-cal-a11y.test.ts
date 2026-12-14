import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { plantingMovedMessage } from '../src/lib/calendar-gantt'
import { scrollOptionIntoList } from '../src/lib/listbox-scroll'

// 비료 처방·작기 캘린더·지역 고르기 접근성(2026-11 Modern Web Guidance 1차) — jsdom 이 없어 순수 함수 + 소스 구조로 확인한다.
const SRC = join(__dirname, '..', 'src')
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf-8')
const fertilizer = read('components/dashboard/fertilizer/FertilizerFlow.tsx')
const flowCanvas = read('components/dashboard/fertilizer/FlowCanvas.tsx')
const listbox = read('components/dashboard/RegionListbox.tsx')
const farmRail = read('components/farm/FarmRail.tsx')
const calendarPage = read('components/dashboard/calendar/CalendarPage.tsx')
const timeline = read('components/dashboard/calendar/CalendarTimeline.tsx')
const todayCard = read('components/dashboard/calendar/CalendarTodayCard.tsx')
const compare = read('components/dashboard/calendar/CalendarRegionCompare.tsx')
const spinner = read('components/common/LoadingSpinner.tsx')

function fakeBox(top: number, height: number) {
  return { top, bottom: top + height }
}

describe('scrollOptionIntoList — 현재 칸이 보이게 목록만 굴린다', () => {
  const make = (listTop: number, listH: number, optTop: number, optH: number, scrollTop = 0) => {
    const list = { scrollTop, getBoundingClientRect: () => fakeBox(listTop, listH) } as unknown as HTMLElement
    const option = { getBoundingClientRect: () => fakeBox(optTop, optH) } as unknown as HTMLElement
    return { list, option }
  }
  it('아래로 벗어나면 모자란 만큼만 내린다', () => {
    const { list, option } = make(100, 320, 400, 44)
    scrollOptionIntoList(list, option)
    expect(list.scrollTop).toBe(24)
  })
  it('위로 벗어나면 그만큼 올린다', () => {
    const { list, option } = make(100, 320, 80, 44, 200)
    scrollOptionIntoList(list, option)
    expect(list.scrollTop).toBe(180)
  })
  it('이미 보이면 그대로', () => {
    const { list, option } = make(100, 320, 150, 44, 50)
    scrollOptionIntoList(list, option)
    expect(list.scrollTop).toBe(50)
  })
  it('요소가 없으면 아무것도 안 한다', () => {
    expect(() => scrollOptionIntoList(null, null)).not.toThrow()
  })
})

describe('비료 ② 작물 찾기 — 콤보 상자', () => {
  it('입력칸이 combobox 이고 목록·현재 칸을 가리킨다', () => {
    expect(fertilizer).toMatch(/id="fertilizer-crop-search"\s+type="search"\s+role="combobox"/)
    expect(fertilizer).toMatch(/aria-controls=\{CROP_LIST_ID\}/)
    expect(fertilizer).toMatch(/aria-activedescendant=\{activeOptionId\}/)
  })
  it('↑↓로 칸을 옮기고 Enter(isCommitEnter)는 현재 칸을 고른다', () => {
    expect(fertilizer).toMatch(/e\.key === 'ArrowDown' && showList/)
    expect(fertilizer).toMatch(/e\.key === 'ArrowUp' && showList/)
    expect(fertilizer).toMatch(/isCommitEnter\(e\) && showList && chosen/)
  })
  it('선택지는 포커스를 받지 않는 li role=option(단추 아님)', () => {
    expect(fertilizer).toMatch(/<li key=\{item\.code\} id=\{`\$\{CROP_LIST_ID\}-\$\{index\}`\} role="option"/)
    expect(fertilizer).not.toMatch(/<button type="button" role="option"/)
  })
  it('처방 퇴비량 따르기 체크는 .orfa-check(DESIGN §11)', () => {
    expect(fertilizer).toMatch(/organicFollow: e\.target\.checked[\s\S]{0,120}className="orfa-check"/)
    expect(fertilizer).not.toMatch(/accent-\[var\(--orfa-brand\)\]/)
  })
  it('저장 기록 지우기 단추는 <summary> 밖', () => {
    const summary = fertilizer.slice(fertilizer.indexOf('<summary className="flex min-h-11'), fertilizer.indexOf('</summary>'))
    expect(summary).not.toMatch(/<button/)
    expect(fertilizer).toMatch(/<\/details>\s+<button type="button" aria-label=\{`\$\{record\.title\} 저장 기록 지우기`\}/)
  })
  it('복사·저장 알림 칸은 늘 있고 글만 바뀐다', () => {
    expect(fertilizer).toMatch(/<p role="status" className=\{cn\('text-label font-normal text-muted-foreground', notice && 'mt-2'\)\}>\{notice\}<\/p>/)
    expect(fertilizer).not.toMatch(/\{notice \? <p role="status"/)
  })
  it('⑦로 내려간 뒤 ⑦ 제목으로 포커스(preventScroll)', () => {
    expect(fertilizer).toMatch(/await \(node\.scrollIntoView\(/)
    expect(fertilizer).toMatch(/getElementById\(`\$\{PREP_NODE_ID\}-title`\)\?\.focus\(\{ preventScroll: true \}\)/)
    expect(flowCanvas).toMatch(/<h2 id=\{id \? `\$\{id\}-title` : undefined\} tabIndex=\{id \? -1 : undefined\}/)
  })
})

describe('지역 고르기(RegionListbox) — 고르기 전용 콤보 상자', () => {
  it('트리거가 role=combobox, 선택지는 포커스 없는 div role=option', () => {
    expect(listbox).toMatch(/type="button"\s+role="combobox"/)
    expect(listbox).toMatch(/<div\s+id=\{optionId\}\s+key=\{option\}\s+role="option"/)
    expect(listbox).not.toMatch(/<button[^>]*\n[^>]*role="option"/)
  })
  it('Home·End, 현재 칸 스크롤', () => {
    expect(listbox).toMatch(/event\.key === 'Home' \|\| event\.key === 'End'/)
    expect(listbox).toMatch(/scrollOptionIntoList\(listRef\.current, document\.getElementById\(activeOptionId\)\)/)
  })
  it('FarmRail 지역 검색도 현재 칸을 목록 안에서 보이게 한다', () => {
    expect(farmRail).toMatch(/scrollOptionIntoList\(listRef\.current, document\.getElementById\(activeOptionId\)\)/)
    expect(farmRail).toMatch(/<ul ref=\{listRef\} id=\{listId\} role="listbox"/)
  })
})

describe('작기 캘린더', () => {
  it('타임라인은 세로 밀기를 막지 않는다(touch-pan-y), 손잡이만 touch-action none', () => {
    expect(timeline).toMatch(/className="block select-none touch-pan-y"/)
    expect(timeline).not.toMatch(/select-none touch-none/)
    expect(timeline).toMatch(/touchAction: 'none'/)
  })
  it('심는 날을 옮기면 날짜를 한 번 알린다', () => {
    expect(timeline).toMatch(/<p role="status" className="sr-only">\{moveMessage\}<\/p>/)
    expect(timeline).toMatch(/if \(commit && d\.last !== d\.originStart\) announceMove\(d\.last\)/)
    expect(plantingMovedMessage('이앙', '2026-05-20')).toBe('이앙 5월 20일(수)로 옮김')
    expect(plantingMovedMessage('', '2026-11-14')).toBe('심는 날 11월 14일(토)로 옮김')
  })
  it('휴대폰 구획 전환은 보기 전환(role=group + aria-pressed), 가짜 탭 아님', () => {
    expect(calendarPage).toMatch(/role="group" aria-label="캘린더 구획"/)
    expect(calendarPage).not.toMatch(/role="tablist"|role="tab"/)
    expect(calendarPage).toMatch(/aria-pressed=\{activeTab === t\.id\}/)
  })
  it('링크 복사는 성공·실패를 보이는 글 + 늘 있는 status 로 알린다', () => {
    expect(todayCard).toMatch(/'복사했습니다' : '복사하지 못했습니다'/)
    expect(todayCard).toMatch(/<span role="status"/)
    expect(todayCard).not.toMatch(/catch\(\(\) => undefined\)/)
  })
  it('지역 비교 표 둘레는 이름 붙은 포커스 구역', () => {
    expect(compare).toMatch(/className="overflow-x-auto" role="region" aria-label=\{`[^`]+`\} tabIndex=\{0\}/)
  })
  it('불러오는 중 회전 표시에 읽히는 이름이 있다', () => {
    expect(spinner).toMatch(/<span className="sr-only">\{label\}<\/span>/)
    expect(calendarPage).toMatch(/<LoadingSpinner label="작기 캘린더를 불러오는 중" \/>/)
  })
})
