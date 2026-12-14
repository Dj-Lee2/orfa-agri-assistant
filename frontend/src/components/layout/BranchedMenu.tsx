import { useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { ChevronRight, ExternalLink } from 'lucide-react'
import type { NavIcon } from './nav-items'
import './BranchedMenu.css'

/**
 * 가지 메뉴 — React Bits「Branched Menu」(MIT, reactbits.dev/micro/branched-menu)를 ORFA에 맞게 옮김.
 * 묶음을 펼치면 왼쪽 줄기에서 하위 화면마다 굽은 가지가 뻗고, 고른 화면까지 강조선이 줄기를 따라 그려진다.
 * 원본과 달리: 하위 항목은 실제 링크(<a href>)라 새 탭 열기·주소 복사가 되고, 지금 화면(active)은
 * 바깥(주소)에서 정한다. 아이콘은 사이트가 쓰는 lucide를 그대로 쓴다(hugeicons 의존성 없음).
 */
export interface BranchedMenuChild {
  value: string
  label: string
  href: string
  icon?: NavIcon
  external?: boolean
}

export interface BranchedMenuSection {
  id: string
  label: string
  children: BranchedMenuChild[]
}

export interface BranchedMenuProps {
  sections: BranchedMenuSection[]
  /** 펼친 묶음 id — 바깥에서 관리(지금 화면의 묶음을 자동으로 펼치기 위해) */
  open: ReadonlySet<string>
  onToggle: (id: string, open: boolean) => void
  /** 지금 화면의 value(href) */
  active: string
  /** 내부 링크를 눌렀을 때(수정 키 없이) — 라우터 이동은 바깥에서 */
  onSelect: (child: BranchedMenuChild) => void
  rowHeight?: number
  indent?: number
  trunk?: number
  radius?: number
  lineWidth?: number
  fontSize?: number
  drawDuration?: number
  foldDuration?: number
}

const PAD = 6
const MARK = 16

export default function BranchedMenu({
  sections,
  open,
  onToggle,
  active,
  onSelect,
  rowHeight = 36,
  indent = 40,
  trunk = 14,
  radius = 10,
  lineWidth = 1.5,
  fontSize = 15,
  drawDuration = 400,
  foldDuration = 300,
}: BranchedMenuProps) {
  const navRef = useRef<HTMLDivElement>(null)
  const heads = useRef<(HTMLButtonElement | null)[]>([])
  const markerRef = useRef<HTMLSpanElement>(null)
  // 첫 그리기에서는 강조선을 그리는 움직임 없이 바로 보인다(페이지를 열 때마다 선이 그려지면 산만하다).
  const [ready, setReady] = useState(false)

  const activeSection = sections.findIndex((section) => section.children.some((child) => child.value === active))
  const markerShown = activeSection >= 0 && open.has(sections[activeSection].id)

  useLayoutEffect(() => {
    const place = (glide: boolean) => {
      const marker = markerRef.current
      const head = heads.current[activeSection]
      if (!marker) return
      const on = markerShown && head
      if (!glide) marker.style.transition = 'none'
      if (on) marker.style.top = `${head.offsetTop + (head.offsetHeight - MARK) / 2}px`
      marker.toggleAttribute('data-on', Boolean(on))
      if (!glide) {
        void marker.offsetHeight
        marker.style.transition = ''
      }
    }
    place(ready)
    let first = true
    const observer = new ResizeObserver(() => {
      if (first) {
        first = false
        return
      }
      place(false)
    })
    if (navRef.current) observer.observe(navRef.current)
    return () => observer.disconnect()
  }, [activeSection, markerShown, sections, fontSize, rowHeight, ready])

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => setReady(true))
    return () => cancelAnimationFrame(frame)
  }, [])

  const r = Math.min(radius, rowHeight / 2 - 2)
  const endX = indent - 8
  const rowY = (k: number) => PAD + k * rowHeight + rowHeight / 2
  const branch = (k: number) => `M ${trunk} ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`
  const reach = (k: number) => `M ${trunk} 0 V ${rowY(k) - r} A ${r} ${r} 0 0 0 ${trunk + r} ${rowY(k)} H ${endX}`
  const length = (k: number) => rowY(k) - r + (Math.PI * r) / 2 + (endX - trunk - r)

  const clickChild = (event: MouseEvent<HTMLAnchorElement>, child: BranchedMenuChild) => {
    if (child.external) return
    // 새 탭·새 창(가운데 단추, Ctrl/⌘/Shift)은 브라우저에 맡긴다.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    onSelect(child)
  }

  return (
    // 바깥(사이드바)의 nav "ORFA 기능"이 이미 길잡이 구역이라 여기는 <div> — 같은 메뉴가 구역 목록에 두 번 뜨지 않게.
    <div
      ref={navRef}
      className="branched-menu"
      data-ready={ready ? '' : undefined}
      style={
        {
          // 글자는 rem(기본 16px에서 fontSize px 그대로) — 브라우저 기본 글자 크기를 키우면 메뉴도 커진다
          '--bm-font': `${fontSize / 16}rem`,
          '--bm-row': `${rowHeight}px`,
          '--bm-indent': `${indent}px`,
          '--bm-line-w': lineWidth,
          '--bm-draw': `${drawDuration}ms`,
          '--bm-fold': `${foldDuration}ms`,
        } as CSSProperties
      }
    >
      <span ref={markerRef} className="branched-menu__marker" aria-hidden="true" />
      {sections.map((section, i) => {
        const isOpen = open.has(section.id)
        const kids = section.children
        const bodyH = PAD * 2 + kids.length * rowHeight
        const bodyId = `branched-menu-${section.id}`
        return (
          <div key={section.id} className="branched-menu__section" data-open={isOpen ? '' : undefined}>
            <button
              ref={(el) => {
                heads.current[i] = el
              }}
              type="button"
              className="branched-menu__head"
              aria-expanded={isOpen}
              aria-controls={bodyId}
              data-active={i === activeSection ? '' : undefined}
              onClick={() => onToggle(section.id, !isOpen)}
            >
              <span className="branched-menu__head-label">{section.label}</span>
              <ChevronRight className="branched-menu__chevron" strokeWidth={1.8} aria-hidden="true" />
            </button>
            <div id={bodyId} className="branched-menu__body" inert={!isOpen}>
              <div className="branched-menu__fold">
                <div className="branched-menu__tree" style={{ height: bodyH }}>
                  <svg className="branched-menu__lines" width={indent} height={bodyH} aria-hidden="true">
                    <path className="branched-menu__base" d={`M ${trunk} 0 V ${rowY(kids.length - 1) - r}`} />
                    {kids.map((kid, k) => (
                      <path key={kid.value} className="branched-menu__base" d={branch(k)} />
                    ))}
                    {kids.map((kid, k) => (
                      <path
                        key={kid.value}
                        className="branched-menu__reach"
                        d={reach(k)}
                        style={{ strokeDasharray: length(k), strokeDashoffset: kid.value === active ? 0 : length(k) }}
                      />
                    ))}
                  </svg>
                  <ul className="branched-menu__list">
                  {kids.map((kid) => {
                    const isActive = kid.value === active
                    const KidIcon = kid.icon
                    return (
                      <li key={kid.value}>
                        <a
                          href={kid.href}
                          className="branched-menu__item"
                          aria-current={isActive ? 'page' : undefined}
                          data-active={isActive ? '' : undefined}
                          {...(kid.external ? { target: '_blank', rel: 'noopener noreferrer', 'aria-label': `${kid.label} (새 창에서 열기)` } : {})}
                          onClick={(event) => clickChild(event, kid)}
                        >
                          {KidIcon ? (
                            <span className="branched-menu__icon" aria-hidden="true">
                              <KidIcon className="size-4" strokeWidth={1.8} aria-hidden="true" />
                            </span>
                          ) : null}
                          <span className="branched-menu__label">{kid.label}</span>
                          {kid.external ? <ExternalLink className="branched-menu__ext" aria-hidden="true" /> : null}
                        </a>
                      </li>
                    )
                  })}
                  </ul>
                </div>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
