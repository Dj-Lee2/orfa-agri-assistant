import { forwardRef, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { Popover } from '@base-ui/react/popover'
import { CalendarDays, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  WEEKDAYS, addDays, addMonths, formatKoreanDate, monthGrid, parseIso, sameDay, toIso, todayYmd, weekday, withYearMonth, yearOptions, type Ymd,
} from '@/lib/date-picker'

type View = 'day' | 'month' | 'year'

const HEAD_BUTTON =
  'inline-flex h-10 items-center gap-0.5 rounded-lg px-2 text-subheading text-foreground tabular-nums hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring aria-expanded:bg-muted'
const PICK_CELL =
  'grid h-11 place-items-center rounded-lg text-body tabular-nums outline-none transition-[background-color,color] duration-100 focus-visible:ring-2 focus-visible:ring-ring'

/**
 * 날짜 고르기 — 브라우저 기본 달력 대신 사이트 모양(남색 선택·44px 칸·한국어 요일).
 * 값은 'YYYY-MM-DD' 문자열. 키보드: ←→ 하루, ↑↓ 한 주, PageUp/Down 한 달(Shift+ 한 해), Home/End 주 처음·끝, Enter 고르기, Esc 닫기.
 * 달력 머리의 '2026년'·'10월'을 누르면 연도·월 칸이 나와 한 번에 옮긴다(달 넘김 단추를 여러 번 누르지 않게).
 * minYear·maxYear: 연도 칸 범위(기본 올해 −60 ~ +5).
 */
export const DatePicker = forwardRef<HTMLButtonElement, {
  value: string
  onChange: (iso: string) => void
  id?: string
  label: string
  placeholder?: string
  className?: string
  minYear?: number
  maxYear?: number
  /** 저장할 때 비어 있던 칸 — aria-invalid와 오류 문구(id) 잇기 */
  invalid?: boolean
  describedBy?: string
}>(function DatePicker({ value, onChange, id, label, placeholder = '날짜 고르기', className, minYear, maxYear, invalid, describedBy }, ref) {
  const selected = parseIso(value)
  const today = useMemo(() => todayYmd(), [])
  const [open, setOpen] = useState(false)
  const [focus, setFocus] = useState<Ymd>(selected ?? today)
  const [view, setView] = useState<View>('day')
  const gridRef = useRef<HTMLDivElement | null>(null)
  const pickerRef = useRef<HTMLDivElement | null>(null)
  const years = yearOptions(minYear ?? today.y - 60, maxYear ?? today.y + 5, focus.y)

  // 열 때마다 고른 날(없으면 오늘)의 달을 날짜 칸으로 보여 준다
  useEffect(() => {
    if (open) {
      setFocus(parseIso(value) ?? today)
      setView('day')
    }
  }, [open, value, today])

  // 연도·월 칸을 열면 지금 연도·월에 초점(연도 칸은 그 해가 보이게 스크롤)
  useEffect(() => {
    if (!open || view === 'day') return
    const frame = requestAnimationFrame(() => {
      const cell = pickerRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]')
      cell?.scrollIntoView?.({ block: 'center' })
      cell?.focus({ preventScroll: true })
    })
    return () => cancelAnimationFrame(frame)
  }, [open, view, focus.y, focus.m])

  // 키보드로 옮긴 날 칸에 초점 — 팝업이 막 열렸을 때는 아직 칸이 없을 수 있어 다음 프레임에 한 번 더
  useEffect(() => {
    if (!open || view !== 'day') return
    const focusCell = () => {
      const cell = gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${toIso(focus)}"]`)
      if (cell && document.activeElement !== cell) cell.focus({ preventScroll: true })
      return Boolean(cell)
    }
    if (focusCell()) return
    const frame = requestAnimationFrame(() => { focusCell() })
    return () => cancelAnimationFrame(frame)
  }, [open, focus, view])

  const toggleView = (next: View) => setView((cur) => (cur === next ? 'day' : next))
  const pickYear = (y: number) => { setFocus(withYearMonth(focus, y, focus.m)); setView('day') }
  const pickMonth = (m: number) => { setFocus(withYearMonth(focus, focus.y, m)); setView('day') }
  // 연도(4칸)·월(3칸) 칸 키보드: ←→ 하나, ↑↓ 한 줄, Enter 고르기
  const onPickerKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const cols = view === 'year' ? 4 : 3
    const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }
    const delta = step[event.key]
    if (delta == null) return
    event.preventDefault()
    if (view === 'year') {
      const i = Math.max(0, Math.min(years.length - 1, years.indexOf(focus.y) + delta))
      setFocus(withYearMonth(focus, years[i], focus.m))
    } else {
      setFocus(withYearMonth(focus, focus.y, Math.max(1, Math.min(12, focus.m + delta))))
    }
  }

  const initialCell = () => gridRef.current?.querySelector<HTMLButtonElement>('button[tabindex="0"]') ?? true

  const cells = monthGrid(focus.y, focus.m)
  const pick = (date: Ymd) => {
    onChange(toIso(date))
    setOpen(false)
  }

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const moves: Record<string, () => Ymd> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      PageUp: () => addMonths(focus, event.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focus, event.shiftKey ? 12 : 1),
      Home: () => addDays(focus, -weekday(focus)),
      End: () => addDays(focus, 6 - weekday(focus)),
    }
    const move = moves[event.key]
    if (move) {
      event.preventDefault()
      setFocus(move())
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      pick(focus)
    }
  }

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        ref={ref}
        id={id}
        aria-label={`${label}${selected ? `, ${formatKoreanDate(selected)}` : ', 고르지 않음'}`}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        className={cn(
          '@container orfa-press inline-flex h-11 min-w-0 items-center gap-2 rounded-lg border border-border bg-card px-3 text-left text-body text-foreground tabular-nums outline-none max-[22rem]:px-2.5',
          'hover:border-[var(--orfa-line-strong)] focus-visible:ring-2 focus-visible:ring-ring data-[popup-open]:border-[var(--orfa-brand)] data-[popup-open]:ring-2 data-[popup-open]:ring-[var(--orfa-brand-soft)]',
          className,
        )}
      >
        <CalendarDays className="size-[18px] shrink-0 text-muted-foreground" aria-hidden="true" />
        {/* 칸이 좁으면(휴대폰 두 칸) 연도를 빼고 '5. 20. (수)' — 연도는 달력 머리와 화면 읽기 이름에 있다 */}
        <span className={cn('min-w-0 flex-1 truncate @[12rem]:hidden', !selected && 'text-muted-foreground')} aria-hidden="true">
          {selected ? formatKoreanDate(selected, { short: true }) : placeholder}
        </span>
        <span className={cn('hidden min-w-0 flex-1 truncate @[12rem]:inline', !selected && 'text-muted-foreground')} aria-hidden="true">
          {selected ? formatKoreanDate(selected) : placeholder}
        </span>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={6} collisionPadding={12} className="z-50">
          <Popover.Popup
            initialFocus={initialCell}
            className="w-[min(328px,calc(100vw-24px))] rounded-xl border border-border bg-card p-3 text-foreground shadow-[var(--orfa-shadow-lift)] outline-none data-[ending-style]:opacity-0 data-[starting-style]:opacity-0 transition-opacity duration-100"
          >
            <div className="flex items-center justify-between gap-2 pb-2">
              <button type="button" onClick={() => setFocus(addMonths(focus, view === 'month' ? -12 : -1))} aria-label={view === 'month' ? '이전 해' : '이전 달'}
                className={cn('grid size-10 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'year' && 'invisible')}>
                <ChevronLeft className="size-5" aria-hidden="true" />
              </button>
              <Popover.Title className="flex items-center gap-0.5" aria-live="polite">
                <button type="button" className={HEAD_BUTTON} aria-expanded={view === 'year'} aria-label={`연도 고르기, ${focus.y}년`} onClick={() => toggleView('year')}>
                  {focus.y}년<ChevronDown className={cn('size-4 text-muted-foreground transition-transform duration-100', view === 'year' && 'rotate-180')} aria-hidden="true" />
                </button>
                <button type="button" className={HEAD_BUTTON} aria-expanded={view === 'month'} aria-label={`월 고르기, ${focus.m}월`} onClick={() => toggleView('month')}>
                  {focus.m}월<ChevronDown className={cn('size-4 text-muted-foreground transition-transform duration-100', view === 'month' && 'rotate-180')} aria-hidden="true" />
                </button>
              </Popover.Title>
              <button type="button" onClick={() => setFocus(addMonths(focus, view === 'month' ? 12 : 1))} aria-label={view === 'month' ? '다음 해' : '다음 달'}
                className={cn('grid size-10 place-items-center rounded-lg text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', view === 'year' && 'invisible')}>
                <ChevronRight className="size-5" aria-hidden="true" />
              </button>
            </div>
            {/* 연도·월 칸은 날짜 칸 위에 겹쳐 그려 팝업 크기가 바뀌지 않게 한다 */}
            <div className="relative">
            {view === 'year' ? (
              <div ref={pickerRef} role="listbox" aria-label="연도" onKeyDown={onPickerKey}
                className="absolute inset-0 z-10 grid grid-cols-4 content-start gap-1 overflow-y-auto overscroll-contain bg-card pr-1">
                {years.map((y) => {
                  const current = y === focus.y
                  return (
                    <button key={y} type="button" role="option" aria-selected={current} tabIndex={current ? 0 : -1} data-year={y} onClick={() => pickYear(y)}
                      className={cn(PICK_CELL, current ? 'bg-primary font-semibold text-primary-foreground' : 'hover:bg-muted', !current && y === today.y && 'font-semibold ring-1 ring-inset ring-[var(--orfa-line-strong)]')}>
                      {y}
                    </button>
                  )
                })}
              </div>
            ) : null}
            {view === 'month' ? (
              <div ref={pickerRef} role="listbox" aria-label={`${focus.y}년의 월`} onKeyDown={onPickerKey} className="absolute inset-0 z-10 grid grid-cols-3 grid-rows-4 gap-2 bg-card py-1">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
                  const current = m === focus.m
                  return (
                    <button key={m} type="button" role="option" aria-selected={current} tabIndex={current ? 0 : -1} data-month={m} onClick={() => pickMonth(m)}
                      className={cn(PICK_CELL, 'h-auto', current ? 'bg-primary font-semibold text-primary-foreground' : 'hover:bg-muted', !current && m === today.m && focus.y === today.y && 'font-semibold ring-1 ring-inset ring-[var(--orfa-line-strong)]')}>
                      {m}월
                    </button>
                  )
                })}
              </div>
            ) : null}
            <div aria-hidden={view !== 'day' ? true : undefined} inert={view !== 'day' ? true : undefined} className={cn(view !== 'day' && 'invisible')} role="grid" aria-label={`${focus.y}년 ${focus.m}월`} ref={gridRef} onKeyDown={onGridKey}>
              <div role="row" className="grid grid-cols-7">
                {WEEKDAYS.map((name, i) => (
                  <span key={name} role="columnheader" aria-label={`${name}요일`}
                    className={cn('grid h-8 place-items-center text-label', i === 0 ? 'text-danger' : i === 6 ? 'text-rain' : 'text-muted-foreground')}>
                    {name}
                  </span>
                ))}
              </div>
              {Array.from({ length: 6 }, (_, row) => (
                <div role="row" key={row} className="grid grid-cols-7">
                  {cells.slice(row * 7, row * 7 + 7).map(({ date, inMonth }) => {
                    const iso = toIso(date)
                    const isSelected = sameDay(date, selected)
                    const isToday = sameDay(date, today)
                    const isFocus = sameDay(date, focus)
                    const day = weekday(date)
                    return (
                      <span role="gridcell" key={iso} aria-selected={isSelected}>
                        <button
                          type="button"
                          data-date={iso}
                          tabIndex={isFocus ? 0 : -1}
                          onClick={() => pick(date)}
                          aria-label={`${formatKoreanDate(date)}${isToday ? ', 오늘' : ''}`}
                          aria-current={isToday ? 'date' : undefined}
                          className={cn(
                            'relative mx-auto grid size-10 place-items-center rounded-lg text-body tabular-nums outline-none transition-[background-color,color] duration-100 max-md:size-11',
                            'focus-visible:ring-2 focus-visible:ring-ring',
                            isSelected
                              ? 'bg-primary font-semibold text-primary-foreground'
                              : cn('hover:bg-muted', !inMonth ? 'text-[var(--orfa-placeholder)]' : day === 0 ? 'text-danger' : day === 6 ? 'text-rain' : 'text-foreground'),
                            isToday && !isSelected && 'font-semibold ring-1 ring-inset ring-[var(--orfa-line-strong)]',
                          )}
                        >
                          {date.d}
                        </button>
                      </span>
                    )
                  })}
                </div>
              ))}
            </div>
            </div>
            <div className="mt-2 flex items-center justify-between border-t border-border pt-2">
              <button type="button" onClick={() => pick(today)}
                className="inline-flex h-10 items-center rounded-lg px-3 text-label text-foreground hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                오늘
              </button>
              {selected ? (
                <button type="button" onClick={() => { onChange(''); setOpen(false) }}
                  className="inline-flex h-10 items-center rounded-lg px-3 text-label text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  지우기
                </button>
              ) : null}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
})
