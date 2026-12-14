import { useEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { scrollOptionIntoList } from '@/lib/listbox-scroll'

// 지역 선택 커스텀 리스트박스 — 기상 RegionPicker 에서 추출(BRIEF D4). 기상·작기 캘린더가
// 같은 위젯을 공유한다. absolute 오버레이·키보드 내비게이션·터치 드래그 스크롤 안전 처리 포함.
// 접근성: APG '고르기 전용 콤보 상자'(select-only combobox) — 트리거가 role=combobox 라 이름표('시도')가
// 이름, 보이는 글(고른 값)이 값으로 읽힌다. 선택지는 포커스를 받지 않는 role=option 이고, ↑↓·Home·End로
// 움직이는 '현재 칸'은 aria-activedescendant 로 알린다.
export default function RegionListbox({ id, value, options, placeholder, onChange, disabled }: {
  id: string
  value: string
  options: string[]
  placeholder: string
  onChange: (v: string) => void
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const wrapperRef = useRef<HTMLDivElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const listRef = useRef<HTMLDivElement | null>(null)
  // Home·End로 열 때 처음 둘 칸(없으면 고른 값)
  const openAtRef = useRef<number | null>(null)
  const listboxId = `${id}-listbox`
  const activeOptionId = open && options.length ? `${listboxId}-option-${activeIndex}` : undefined
  const isDisabled = Boolean(disabled)

  useEffect(() => {
    if (!open) return undefined
    const closeIfOutside = (event: MouseEvent | TouchEvent) => {
      const target = event.target
      if (target instanceof Node && wrapperRef.current && !wrapperRef.current.contains(target)) {
        setOpen(false)
      }
    }
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', closeIfOutside)
    document.addEventListener('touchstart', closeIfOutside)
    document.addEventListener('keydown', closeOnEscape)
    return () => {
      document.removeEventListener('mousedown', closeIfOutside)
      document.removeEventListener('touchstart', closeIfOutside)
      document.removeEventListener('keydown', closeOnEscape)
    }
  }, [open])

  useEffect(() => {
    if (isDisabled) setOpen(false)
  }, [isDisabled])

  useEffect(() => {
    if (!open) return
    const selectedIndex = options.indexOf(value)
    setActiveIndex(openAtRef.current ?? (selectedIndex >= 0 ? selectedIndex : 0))
    openAtRef.current = null
    window.requestAnimationFrame(() => {
      // 패널이 오버레이(absolute)라 래퍼 박스에 포함되지 않는다 — 패널 자체를
      // 뷰포트 안으로 끌어와야 화면 하단 근처에서 잘리지 않는다.
      panelRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
    })
  }, [open, options, value])

  // ↑↓로 움직인 칸이 목록 상자(최대 320px) 밖이면 그 칸이 보이게 목록만 굴린다(이미 보이면 그대로, 화면은 안 움직임)
  useEffect(() => {
    if (!activeOptionId) return
    scrollOptionIntoList(listRef.current, document.getElementById(activeOptionId))
  }, [activeOptionId])

  const chooseOption = (option: string) => {
    onChange(option)
    setOpen(false)
  }

  const moveActive = (direction: 1 | -1) => {
    setActiveIndex((current) => {
      if (!options.length) return 0
      return (current + direction + options.length) % options.length
    })
  }

  const handleTriggerKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (isDisabled) return
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (!open) {
        setOpen(true)
        return
      }
      moveActive(event.key === 'ArrowDown' ? 1 : -1)
      return
    }
    if ((event.key === 'Home' || event.key === 'End') && options.length) {
      event.preventDefault()
      const target = event.key === 'Home' ? 0 : options.length - 1
      if (open) {
        setActiveIndex(target)
      } else {
        openAtRef.current = target
        setOpen(true)
      }
      return
    }
    if (event.key === 'Tab' && open) {
      setOpen(false)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      if (open && options[activeIndex]) {
        chooseOption(options[activeIndex])
      } else {
        setOpen(true)
      }
    }
  }

  return (
    <div ref={wrapperRef} className="relative mt-1.5">
      <button
        id={id}
        type="button"
        role="combobox"
        disabled={isDisabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        onClick={() => setOpen((current) => (isDisabled ? false : !current))}
        onKeyDown={handleTriggerKeyDown}
        className={`orfa-weather-listbox-trigger orfa-weather-input orfa-control orfa-press flex w-full items-center justify-between gap-2 px-3 text-left disabled:bg-[var(--orfa-tint)] disabled:text-[var(--orfa-placeholder)] ${
          value ? 'text-[var(--orfa-ink)]' : 'text-[var(--orfa-faint)]'
        }`}
      >
        <span className="min-w-0 flex-1 truncate">{value || placeholder}</span>
        <svg aria-hidden="true" viewBox="0 0 24 24" className={`size-4 shrink-0 text-[var(--orfa-faint)] transition ${open ? 'rotate-180' : ''}`}>
          <path d="M7 10l5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {open ? (
        <div
          id={listboxId}
          ref={panelRef}
          role="listbox"
          aria-labelledby={id}
          // 인플로우(mt-2)로 그리면 열릴 때 아래 내용 전체가 밀린다 — 검색 결과(위쪽)와
          // 같은 absolute 오버레이로 트리거 위에 띄운다.
          className="orfa-weather-listbox-panel orfa-interaction-surface absolute left-0 right-0 top-[calc(100%+8px)] z-30 overflow-hidden rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-white shadow-[0_18px_44px_-30px_rgba(25,31,40,0.35)]"
        >
          <div ref={listRef} className="max-h-[min(320px,52dvh)] overflow-y-auto overscroll-contain py-1">
            {options.length ? options.map((option, index) => {
              const selected = option === value
              const active = index === activeIndex
              const optionId = `${listboxId}-option-${index}`
              return (
                <div
                  id={optionId}
                  key={option}
                  role="option"
                  aria-selected={selected}
                  onMouseEnter={() => setActiveIndex(index)}
                  onPointerDown={(event) => {
                    // 마우스만 누르는 즉시 선택(데스크톱 반응성 유지). 터치는 여기서 고르면
                    // 목록을 스크롤하려고 손을 대는 순간 선택돼 버리므로, 탭이 끝난 click에서만
                    // 선택한다 — 드래그 스크롤이면 click이 발생하지 않는다.
                    if (event.pointerType !== 'mouse') return
                    event.preventDefault()
                    chooseOption(option)
                  }}
                  onClick={() => chooseOption(option)}
                  className={`orfa-weather-listbox-option orfa-press flex min-h-11 w-full cursor-pointer items-center px-4 py-2.5 text-left ${
                    selected ? 'bg-[var(--orfa-brand-soft)] font-semibold text-[var(--orfa-brand-deep)]' : active ? 'bg-[var(--orfa-tint)] text-[var(--orfa-ink)]' : 'text-[var(--orfa-ink)] hover:bg-[var(--orfa-tint)]'
                  }`}
                >
                  <span className="min-w-0 flex-1 truncate">{option}</span>
                </div>
              )
            }) : (
              <p className="px-4 py-3 text-[1.125rem] text-[var(--orfa-muted)]">선택할 지역 목록을 불러오지 못했습니다. 앞 단계 지역을 다시 골라 주세요.</p>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
