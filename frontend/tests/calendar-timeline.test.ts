import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { GANTT_DRAG_CAPTION, isoToSerial, keyboardDayStep, scheduleRowKey, shiftIsoDate, snapDeltaDays } from '../src/lib/calendar-gantt'
import {
  assignLanes,
  buildTimelineModel,
  estimateTextWidth,
  monthSpans,
  placePinLabels,
  snapDomainToMonths,
  tenDayColumns,
  timelineTooltip,
} from '../src/lib/calendar-timeline'
import { formatCalendarRange } from '../src/lib/calendar-format'
import type { CalendarItem } from '../src/types/calendar'

// 작업 일정 타임라인(옛 간트 대체) 검증 (ADDENDUM §C-6 · ADDENDUM-2 §F-5 계약 승계).
// jsdom 미설치라 (1) 순수 배치 로직은 직접 호출로, (2) DOM 배선은 소스 구조 단언으로 덮는다.

const ROOT = join(__dirname, '..', 'src')
const timelineSrc = readFileSync(join(ROOT, 'components', 'dashboard', 'calendar', 'CalendarTimeline.tsx'), 'utf-8')
const tableSrc = readFileSync(join(ROOT, 'components', 'dashboard', 'calendar', 'CalendarScheduleTable.tsx'), 'utf-8')
const pageSrc = readFileSync(join(ROOT, 'components', 'dashboard', 'calendar', 'CalendarPage.tsx'), 'utf-8')

function item(p: Partial<CalendarItem> & Pick<CalendarItem, 'type' | 'name' | 'basis' | 'date'>): CalendarItem {
  return { ranged: false, doy_raw: [1], date_end: null, year_offset: 0, basis_detail: '', text: '', ...p }
}

const START = '2026-05-25'
const SEASON_END = '2026-10-20'
const schedules: CalendarItem[] = [
  item({ type: 'transplant', name: '이앙', basis: 'input', date: '2026-05-25', basis_detail: '내가 정한 날' }),
  item({ type: 'seeding', name: '파종', basis: 'offset', date: '2026-04-30', basis_detail: '이앙 25일 전' }),
  item({
    type: 'harvest',
    name: '수확',
    basis: 'gdd',
    date: '2026-10-05',
    date_end: '2026-10-12',
    ranged: true,
    year_offset: 0,
    basis_detail: '적산온도 2500℃ 도달',
    source: 'forecast',
  }),
]
const growth = item({ type: 'growth_range', name: '재배기간', basis: 'gdd', date: '2026-05-25', date_end: '2026-10-20', ranged: true })
const data = { schedules, events: [growth], meta: { start_date: START, season_end_date: SEASON_END } }

describe('모델 — 표와 같은 값, 시간순, 달 단위 도메인', () => {
  const model = buildTimelineModel(data, '2026-07-01')
  it('작업 key 가 표 행 key(scheduleRowKey)와 같고 날짜 글이 표 렌더값과 일치한다', () => {
    schedules.forEach((it, i) => {
      const t = model.tasks.find((x) => x.key === scheduleRowKey(it, i))!
      expect(t).toBeDefined()
      expect(t.dateText).toBe(formatCalendarRange(it))
      expect(t.basisDetail).toBe(it.basis_detail)
    })
  })
  it('작업은 시작일 순으로 정렬된다(파종 → 이앙 → 수확)', () => {
    expect(model.tasks.map((t) => t.name)).toEqual(['파종', '이앙', '수확'])
  })
  it('도메인은 걸치는 달의 1일부터 마지막 달 다음 1일까지(4/1 ~ 11/1)', () => {
    expect(model.domainMin).toBe(isoToSerial('2026-04-01'))
    expect(model.domainMax).toBe(isoToSerial('2026-11-01'))
  })
  it('점 작업은 end=start+1, 기간 작업은 실제 끝, 심는 날만 draggable', () => {
    const by = (n: string) => model.tasks.find((t) => t.name === n)!
    expect(by('이앙').point).toBe(true)
    expect(by('이앙').end).toBe(by('이앙').start + 1)
    expect(by('수확').point).toBe(false)
    expect(by('수확').end).toBe(isoToSerial('2026-10-12'))
    expect(by('이앙').draggable).toBe(true)
    expect(by('파종').draggable).toBe(false)
    expect(by('수확').draggable).toBe(false)
  })
  it('지난 작업(done)은 오늘 기준으로 판정된다(오늘이 일정 밖일 때의 설명 문장은 2026-11 뺌)', () => {
    expect(model.tasks.find((t) => t.name === '파종')!.done).toBe(true)
    expect(model.tasks.find((t) => t.name === '수확')!.done).toBe(false)
  })
  it('드래그 중엔 도메인이 고정되고 심는 날만 바뀐다(축 흔들림 방지)', () => {
    const frozen = buildTimelineModel(data, '2026-07-01', { frozenDomain: [model.domainMin, model.domainMax], plantingOverride: '2026-06-20' })
    expect(frozen.domainMin).toBe(model.domainMin)
    expect(frozen.domainMax).toBe(model.domainMax)
    expect(frozen.tasks.find((t) => t.name === '이앙')!.date).toBe('2026-06-20')
  })
})

describe('달·순 격자', () => {
  it('monthSpans 는 1일 경계로 자르고 라벨은 "n월"', () => {
    const spans = monthSpans(isoToSerial('2026-10-01'), isoToSerial('2027-02-01'))
    expect(spans.map((m) => m.label)).toEqual(['10월', '11월', '12월', '1월'])
    expect(spans[3].year).toBe(2027)
    expect(spans[0].end - spans[0].start).toBe(31)
  })
  it('tenDayColumns 는 상·중·하 = 1~10, 11~20, 21~말일', () => {
    const cols = tenDayColumns(isoToSerial('2026-02-01'), isoToSerial('2026-03-01'))
    expect(cols.map((c) => c.part)).toEqual(['상', '중', '하'])
    expect(cols[0].end - cols[0].start).toBe(10)
    expect(cols[2].end - cols[2].start).toBe(8) // 2026년 2월 21~28
  })
  it('snapDomainToMonths 는 끝 날짜가 말일이어도 그 달을 포함한다', () => {
    const [lo, hi] = snapDomainToMonths(isoToSerial('2026-05-25'), isoToSerial('2026-10-31'))
    expect(lo).toBe(isoToSerial('2026-05-01'))
    expect(hi).toBe(isoToSerial('2026-11-01'))
  })
})

describe('핀 라벨 배치 — 겹치지 않고 범위 안', () => {
  it('날짜순으로 위·아래를 번갈아 두고 같은 줄에서는 gap 이상 떨어진다', () => {
    const pts = [
      { x: 100, width: 80 },
      { x: 110, width: 80 },
      { x: 120, width: 80 },
      { x: 130, width: 80 },
      { x: 140, width: 80 },
    ]
    const placed = placePinLabels(pts, 0, 1000, 10, 3)
    expect(placed.map((p) => p.side)).toEqual(['above', 'below', 'above', 'below', 'above'])
    for (const side of ['above', 'below'] as const) {
      const byLevel = new Map<number, { left: number; right: number }[]>()
      for (const p of placed.filter((q) => q.side === side)) {
        const arr = byLevel.get(p.level) ?? []
        arr.push({ left: p.labelLeft, right: p.labelLeft + p.labelWidth })
        byLevel.set(p.level, arr)
      }
      for (const boxes of byLevel.values()) {
        boxes.sort((a, b) => a.left - b.left)
        for (let i = 1; i < boxes.length; i += 1) expect(boxes[i].left - boxes[i - 1].right).toBeGreaterThanOrEqual(10)
      }
    }
  })
  it('글 상자는 plot 범위 안으로 밀린다', () => {
    const placed = placePinLabels([{ x: 5, width: 100 }, { x: 995, width: 100 }], 0, 1000)
    expect(placed[0].labelLeft).toBe(0)
    expect(placed[1].labelLeft + placed[1].labelWidth).toBe(1000)
  })
  it('estimateTextWidth 는 한글 한 자를 숫자 한 자보다 넓게 센다', () => {
    expect(estimateTextWidth('수', 15)).toBeGreaterThan(estimateTextWidth('1', 15))
    expect(estimateTextWidth('수확', 15)).toBe(30)
  })
  it('작업 순서(order)는 응답 순서를 보존한다 — 끌다가 날짜 순서가 바뀌어도 DOM 이 재배치되지 않게', () => {
    const model = buildTimelineModel(data, '2026-07-01')
    const byName = Object.fromEntries(model.tasks.map((t) => [t.name, t.order]))
    expect(byName).toEqual({ 이앙: 0, 파종: 1, 수확: 2 })
  })
  it('assignLanes 는 겹치는 기간만 다음 레인으로 보내고 최대 레인 수를 넘지 않는다', () => {
    const r = assignLanes([
      { start: 0, end: 10 },
      { start: 5, end: 15 },
      { start: 12, end: 20 },
      { start: 13, end: 21 },
    ], 2)
    expect(r.lane).toEqual([0, 1, 0, 1])
    expect(r.count).toBe(2)
    expect(assignLanes([{ start: 0, end: 10 }, { start: 10, end: 20 }]).count).toBe(1)
  })
})

describe('§C-1 툴팁은 표와 같은 값만 말한다', () => {
  const model = buildTimelineModel(data, '2026-07-01')
  it('툴팁 날짜·근거·상세가 표 렌더값과 정확히 일치하고 글리프 규약을 따른다', () => {
    schedules.forEach((it, i) => {
      const t = model.tasks.find((x) => x.key === scheduleRowKey(it, i))!
      const tip = timelineTooltip(t)
      expect(tip.dateText).toBe(formatCalendarRange(it))
      expect(tip.basisDetail).toBe(it.basis_detail)
      expect(tip.title).toBe(it.name)
    })
    const by = (n: string) => timelineTooltip(model.tasks.find((t) => t.name === n)!)
    expect(by('수확').badgeGlyph).toBe('●')
    expect(by('파종').badgeGlyph).toBe('○')
    expect(by('이앙').badgeGlyph).toBe('▣')
    expect(by('이앙').draggableHint).not.toBeNull()
    expect(by('수확').draggableHint).toBeNull()
  })
  it('툴팁(role=tooltip)이 활성 작업에 뜨고 Esc 로 닫힌다(배선)', () => {
    expect(timelineSrc).toMatch(/role="tooltip"/)
    expect(timelineSrc).toMatch(/tip && activeTask/)
    expect(timelineSrc).toMatch(/=== 'Escape'/)
  })
})

describe('§C-2 그래프 ↔ 표 행 강조가 맞물린다', () => {
  it('표·그래프가 같은 scheduleRowKey 를 쓰고, 강조 상태는 CalendarPage 가 소유한다', () => {
    expect(tableSrc).toMatch(/scheduleRowKey\(item, index\)/)
    expect(pageSrc).toMatch(/const \[activeRowKey, setActiveRowKey\] = useState/)
    expect(pageSrc).toMatch(/activeKey=\{activeRowKey\}/)
    expect(pageSrc).toMatch(/onActiveKeyChange=\{setActiveRowKey\}/)
    expect(pageSrc).toContain('<CalendarTimeline')
  })
})

describe('§C-3 키보드 접근성', () => {
  it('핀이 포커스 가능(tabIndex·role·aria-label)하고 포커스에 활성 키를 세운다', () => {
    expect(timelineSrc).toMatch(/tabIndex=\{0\}/)
    expect(timelineSrc).toMatch(/role="img"/)
    expect(timelineSrc).toMatch(/role: 'button' as const/) // 심는 날 손잡이
    expect(timelineSrc).toMatch(/aria-label=\{`\$\{task\.name\} \$\{task\.dateText\}/)
    expect(timelineSrc).toMatch(/'aria-label': handleAria\(task\)/)
    expect(timelineSrc).toMatch(/onFocus=\{\(\) => onActiveKeyChange\?\.\(task\.key\)\}/)
  })
})

describe('§C-4 비교 지역 겹쳐 보기', () => {
  it('비교 일정은 type:name 으로 매칭돼 점선 외곽선으로 그려진다(배선)', () => {
    expect(timelineSrc).toMatch(/compareByKey\.get\(task\.matchKey\)/)
    expect(timelineSrc).toMatch(/strokeDasharray="3 2"/)
    expect(pageSrc).toMatch(/compareSchedules=\{compareOverlay\?\.schedules \?\? null\}/)
  })
})

describe('§F-5 드래그·키보드로 심는 날 옮기기', () => {
  it('snapDeltaDays 는 px 이동을 하루 격자 정수로만 스냅한다', () => {
    expect(snapDeltaDays(14, 10)).toBe(1)
    expect(snapDeltaDays(16, 10)).toBe(2)
    expect(snapDeltaDays(-33, 10)).toBe(-3)
    expect(snapDeltaDays(50, 0)).toBe(0)
  })
  it('shiftIsoDate 는 월·연 경계를 넘긴다', () => {
    expect(shiftIsoDate('2026-05-31', 1)).toBe('2026-06-01')
    expect(shiftIsoDate('2026-12-31', 1)).toBe('2027-01-01')
  })
  it('keyboardDayStep: ←/→ 하루, Shift 7일, 그 외 null', () => {
    expect(keyboardDayStep('ArrowRight', false)).toBe(1)
    expect(keyboardDayStep('ArrowLeft', true)).toBe(-7)
    expect(keyboardDayStep('Enter', false)).toBeNull()
  })
  it('드래그는 draggable 핀에서만 시작하고 preview→setStartDate 로 동기화되며, Esc 는 원래 날짜로 복귀한다(배선)', () => {
    expect(timelineSrc).toMatch(/if \(!task\.draggable \|\| !draggable \|\| !onPlantingPreview\) return/)
    expect(timelineSrc).toMatch(/previewRef\.current\?\.\(next\)/)
    expect(timelineSrc).toMatch(/snapDeltaDays\(e\.clientX - d\.originClientX, d\.pxPerDay\)/)
    expect(timelineSrc).toMatch(/commitRef\.current\?\.\(commit \? d\.last : d\.originStart\)/)
    expect(timelineSrc).toMatch(/finishDrag\(false\)/)
    // 화살표 키: 하루(Shift 7일) 옮겨 확정하고, 옮긴 날짜를 한 번 알린다
    expect(timelineSrc).toMatch(/const next = shiftIsoDate\(plantIso, step\)\s+onPlantingCommit\(next\)\s+announceMove\(next\)/)
    expect(timelineSrc).toMatch(/cursor: dragging \? 'grabbing' : 'grab'/)
    // 누르자마자 끌기가 시작된다(꾹 누르기 없음). 손잡이는 다른 표시점보다 크고, 끄는 동안 툴팁은 숨긴다
    expect(timelineSrc).not.toMatch(/HOLD_MS/)
    expect(timelineSrc).toMatch(/const onHandlePointerDown = [\s\S]*?dragRef\.current = \{ originClientX: e\.clientX/)
    expect(timelineSrc).toMatch(/const HANDLE_R = (1[0-9]|[2-9][0-9])/)
    expect(timelineSrc).toMatch(/const tip = activeTask && !dragging \? timelineTooltip\(activeTask\) : null/)
    // 이동·놓기는 window 에서 받는다 — 손잡이가 다른 핀 아래를 지나도(분얼비 등) 끊기지 않는다.
    // 끄는 동안 다른 핀은 포인터를 받지 않고, 핀 DOM 순서는 응답 순서로 고정(재배치로 capture 가 풀리지 않게)
    expect(timelineSrc).toMatch(/window\.addEventListener\('pointermove', onMove\)/)
    expect(timelineSrc).toMatch(/window\.addEventListener\('pointerup', onUp\)/)
    expect(timelineSrc).toMatch(/pointerEvents: dragging \? 'none' : undefined/)
    expect(timelineSrc).not.toMatch(/setPointerCapture/)
    // 끄는 동안은 핀·입력 필드(previewDate)만 따라가고, 일정 계산(startDate)은 마우스가
    // DRAG_SETTLE_MS 멈춘 뒤에만 — 움직이는 중에 조회가 나가지 않는다(2026-10-05 결정)
    expect(pageSrc).toMatch(/const DRAG_SETTLE_MS = \d+/)
    expect(pageSrc).toMatch(/onPlantingPreview = useCallback\(\(nextIso: string\) => \{[\s\S]*setPreviewDate\(nextIso\)[\s\S]*window\.setTimeout\(\(\) => \{[\s\S]*setStartDate\(nextIso\)[\s\S]*\}, DRAG_SETTLE_MS\)/)
    expect(pageSrc).not.toMatch(/draggingRef\.current \? 160 : 300/)
    expect(pageSrc).toMatch(/plantingDate=\{previewDate \?\? startDate\}/)
    expect(pageSrc).toMatch(/value=\{previewDate \?\? startDate\}/)
  })
})

describe('§F-3 금지선 — 시뮬레이터지 상담사가 아니다', () => {
  it('F-4 문구의 안전장치 문장이 있고, 그래프 소스에 판정 문구가 없다', () => {
    expect(GANTT_DRAG_CAPTION).toContain('이 화면은 어느 날이 좋은지 판단하지 않습니다')
    for (const word of ['적기', '최적', '권장', '추천', '맞춤']) {
      expect(GANTT_DRAG_CAPTION.includes(word)).toBe(false)
      expect(timelineSrc.includes(word)).toBe(false)
    }
  })
})
