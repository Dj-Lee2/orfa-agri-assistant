import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

import { buildWeeks, calendarMove, countByDate, defaultFocusDay } from '../src/lib/diary-calendar.ts'
import { kstMonthIso, kstTodayIso } from '../src/lib/kst-date.ts'
import { yearRangeErrors, yearValue } from '../src/lib/research-year-range.ts'

const read = (rel: string) => readFileSync(new URL(`../src/${rel}`, import.meta.url), 'utf8')

describe('논문 상세 검색 연도 — 칸별 오류, 누른 뒤에만', () => {
  test('연도 값은 1900~2100 네 자리만', () => {
    expect(yearValue('2020')).toBe(2020)
    expect(yearValue('2')).toBeNull()
    expect(yearValue('')).toBeNull()
    expect(yearValue('2101')).toBeNull()
  })

  test('틀린 칸에만 문구, 뒤집힌 범위는 종료 연도 칸', () => {
    expect(yearRangeErrors('', '')).toEqual({ from: null, to: null, reversed: false })
    const partial = yearRangeErrors('2', '')
    expect(partial.from).toMatch(/시작 연도/)
    expect(partial.to).toBeNull()
    const reversed = yearRangeErrors('2024', '2020')
    expect(reversed.from).toBeNull()
    expect(reversed.to).toMatch(/종료 연도는 시작 연도와 같거나 늦게/)
    expect(reversed.reversed).toBe(true)
  })

  test('검색 단추는 막지 않고, 오류는 칸을 떠난 뒤·검색 뒤에만 aria-invalid·describedby로 잇는다', () => {
    const src = read('components/dashboard/ResearchPage.tsx')
    expect(src).not.toMatch(/disabled=\{!query\.trim\(\) \|\| yearRangeInvalid\}/)
    expect(src).toMatch(/aria-disabled=\{\(loading && activeRequestMatchesDraft\) \|\| undefined\}/)
    expect(src).toMatch(/onBlur=\{\(\) => \{ if \(yearFrom\) setYearTouched/)
    expect(src).toMatch(/aria-describedby=\{shownYearFromError \? 'scienceon-year-from-error' : undefined\}/)
    expect(src).toMatch(/aria-describedby=\{shownYearToError \? 'scienceon-year-to-error' : undefined\}/)
    expect(src).toMatch(/aria-describedby=\{queryMissing \? 'scienceon-query-error' : undefined\}/)
    expect(src).not.toMatch(/aria-invalid=\{yearRangeInvalid\}/)
  })

  test('좁히기는 <h2><button aria-expanded> 아코디언 — 해제 단추는 그 옆(단추 속 단추 없음), 검색 폼은 <search> 랜드마크', () => {
    const src = read('components/dashboard/ResearchPage.tsx')
    const facets = src.slice(src.indexOf('function ResearchFacets('), src.indexOf('function ResearchResultCard('))
    expect(facets).not.toMatch(/<summary className|<details className/)
    expect(facets).toMatch(/<h2 className="grow text-subheading text-foreground">\s*<button\s+ref=\{toggleRef\}\s+type="button"\s+aria-expanded=\{open\}/)
    expect(facets).toMatch(/<div id=\{panelId\} hidden=\{!open\}/)
    expect(src).not.toMatch(/aria-label="현재 페이지 결과 좁히기"/)
    expect(src).toMatch(/<search aria-label="논문·연구자료 검색"/)
  })

  test('접힌 초록은 hidden="until-found"로 찾기에 걸린다(Safari는 예전처럼)', () => {
    const src = read('components/dashboard/ResearchPage.tsx')
    expect(src).toMatch(/'onbeforematch' in HTMLElement\.prototype/)
    expect(src).toMatch(/setAttribute\('hidden', 'until-found'\)/)
    expect(src).toMatch(/addEventListener\('beforematch'/)
  })
})

describe('한국 날짜', () => {
  test('UTC 자정 넘기 전이라도 한국은 다음 날·다음 달', () => {
    const d = new Date('2026-10-31T16:30:00Z') // 한국 11월 1일 01:30
    expect(kstTodayIso(d)).toBe('2026-11-01')
    expect(kstMonthIso(d)).toBe('2026-11')
    expect(kstTodayIso(new Date('2026-11-01T14:59:00Z'))).toBe('2026-11-01')
  })

  test('내 필지 이번 달·일지 기본 날짜가 한국 날짜를 쓴다', () => {
    expect(read('components/parcels/ParcelListPage.tsx')).toMatch(/const month = kstMonthIso\(\)/)
    expect(read('components/parcels/ParcelListPage.tsx')).not.toMatch(/toISOString\(\)\.slice\(0, 7\)/)
    expect(read('components/dashboard/FarmDiaryPage.tsx')).toMatch(/workDate: kstTodayIso\(\)/)
    expect(read('components/parcels/ParcelDashboardPage.tsx')).toMatch(/useState\(\(\) => kstTodayIso\(\)\)/)
  })
})

describe('영농 일지 기록 달력 — 로빙 tabindex·화살표', () => {
  const weeks = buildWeeks(new Date(2026, 9, 1), 3) // 마지막 열: 9/27(일)~10/1(목)
  const counts = countByDate(['2026-09-20', '2026-09-23'])

  test('Tab으로 들어올 칸: 고른 날 → 마지막 기록 날 → 오늘', () => {
    expect(defaultFocusDay(weeks, counts, '2026-09-20')).toBe('2026-09-20')
    expect(defaultFocusDay(weeks, counts, null)).toBe('2026-09-23')
    expect(defaultFocusDay(weeks, {}, null)).toBe('2026-10-01')
  })

  test('↑↓ 하루(같은 주 안), ←→ 한 주, 갈 칸이 없으면 null', () => {
    expect(calendarMove(weeks, '2026-09-23', 'ArrowDown')).toBe('2026-09-24')
    expect(calendarMove(weeks, '2026-09-23', 'ArrowUp')).toBe('2026-09-22')
    expect(calendarMove(weeks, '2026-09-23', 'ArrowRight')).toBe('2026-09-30')
    expect(calendarMove(weeks, '2026-09-23', 'ArrowLeft')).toBe('2026-09-16')
    expect(calendarMove(weeks, '2026-09-13', 'ArrowLeft')).toBeNull()
    expect(calendarMove(weeks, '2026-09-20', 'ArrowUp')).toBeNull()
    expect(calendarMove(weeks, '2026-10-01', 'ArrowDown')).toBeNull() // 10/2는 앞날
    expect(calendarMove(weeks, '2026-09-25', 'ArrowRight')).toBeNull() // 10/2는 앞날
    expect(calendarMove(weeks, '2026-09-23', 'Home')).toBe('2026-09-16')
    expect(calendarMove(weeks, '2026-09-16', 'End')).toBe('2026-09-30')
  })

  test('줄(row)은 화면처럼 요일, 칸 하나만 Tab', () => {
    const src = read('components/dashboard/DiaryActivityCalendar.tsx')
    expect(src).toMatch(/DAY_LABELS\.map\(\(dayLabel, d\) => \(\s*<g key=\{dayLabel\} role="row"/)
    expect(src).toMatch(/tabIndex=\{day === tabDay \? 0 : -1\}/)
    expect(src).toMatch(/scrollIntoView\?\.\(\{ block: 'nearest', inline: 'nearest' \}\)/)
  })
})

describe('폼 오류 잇기', () => {
  test('영농 일지: 빈 칸만 aria-invalid + describedby, 고친 칸만 빠진다, role=alert 없음', () => {
    const src = read('components/dashboard/FarmDiaryPage.tsx')
    expect(src).toMatch(/'aria-describedby': 'diary-form-error'/)
    expect(src).toMatch(/current\.filter\(\(name\) => name !== field\)/)
    expect(src).toMatch(/<p id="diary-form-error"/)
    expect(src).not.toMatch(/role="alert"/)
    expect(src).toMatch(/invalid=\{invalid\('workDate'\)\}/)
    expect(read('components/system/DatePicker.tsx')).toMatch(/aria-invalid=\{invalid \|\| undefined\}/)
  })

  test('필지 대시보드 일지: 빈 작업 내용은 칸 표시·초점·문구 잇기', () => {
    const src = read('components/parcels/ParcelDashboardPage.tsx')
    expect(src).toMatch(/aria-required="true"/)
    expect(src).toMatch(/aria-invalid=\{contentMissing \|\| undefined\}/)
    expect(src).toMatch(/aria-describedby=\{contentMissing \? 'parcel-diary-content-error' : undefined\}/)
    expect(src).toMatch(/contentRef\.current\?\.focus\(\)/)
  })
})

describe('보기 전환·표·목록', () => {
  test('기상 날짜·판단, 토양 더 보기, 작물·병해충은 탭 대신 눌림 단추 묶음', () => {
    const weather = read('components/dashboard/weather/WeatherParts.tsx')
    const soil = read('components/dashboard/soil/SoilParts.tsx')
    const cropPest = read('components/dashboard/CropPestPage.tsx')
    for (const src of [weather, soil, cropPest]) expect(src).not.toMatch(/role="tab(list|panel)?"/)
    expect(weather).toMatch(/role="group" aria-label="시간대 범위"/)
    expect(weather).toMatch(/role="group" aria-label="작업 고르기"/)
    expect(soil).toMatch(/role="group" aria-label="더 보기"/)
    expect(soil).toMatch(/aria-pressed=\{tab === o\.key\}/)
  })

  test('토양 이력 표 스크롤 상자는 이름 붙은 영역 + Tab 한 칸', () => {
    expect(read('components/dashboard/soil/SoilParts.tsx')).toMatch(/role="region" aria-labelledby=\{captionId\} tabIndex=\{0\}/)
  })

  test('토양 좁은 화면 상세는 방문 기록에 쌓고, 초점을 옮긴다', () => {
    const page = read('components/dashboard/SoilPage.tsx')
    expect(page).toMatch(/state: \{ soilLot: \{ region: region\.code, key \} \}/)
    expect(page).toMatch(/if \(historyLot\) navigate\(-1\)/)
    expect(page).toMatch(/\[data-soil-back\]/)
    expect(page).toMatch(/data-parcel-key="\$\{CSS\.escape\(selectedKey\)\}"/)
  })

  test('유기농업자재 줄: 단추 이름은 상표명, ::after로 줄 전체가 눌린다', () => {
    const src = read('components/dashboard/MaterialsPage.tsx')
    expect(src).toMatch(/after:absolute after:inset-0/)
    expect(src).toMatch(/has-\[button:focus-visible\]:bg-muted\/60/)
  })

  test('지도 토양 통계는 낮은 우선순위로 받는다', () => {
    expect(read('components/dashboard/EnvMapPage.tsx')).toMatch(/fetchSoilChemStats\(\{ priority: 'low' \}\)/)
    expect(read('api/dashboard/env-map.ts')).toMatch(/fetch\('\/api\/env-map\/soil', init\)/)
  })

  test('검색칸은 <search>, 휴대폰 작은 단추는 44px 누름 자리', () => {
    const field = read('components/system/SearchField.tsx')
    expect(field).toMatch(/<search className=/)
    expect(field).toMatch(/max-md:after:-inset-2/)
    expect(read('components/dashboard/FarmDiaryPage.tsx')).toMatch(/size-8[^"]*max-md:after:-inset-1\.5/)
    expect(read('components/dashboard/weather/PeriodView.tsx')).toMatch(/min-h-8 cursor-pointer select-none items-center gap-2 text-label text-foreground max-md:min-h-11/)
  })
})
