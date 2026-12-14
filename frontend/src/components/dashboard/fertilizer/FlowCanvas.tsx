// 노드 흐름 캔버스 — 점 무늬 판 위에 노드를 놓고 앞 노드 → 뒤 노드를 선으로 잇는다(토양건강성 실험실 '노드 흐름'과 같은 모양).
// 선은 노드 위치를 재서 그린다: 같은 줄이면 가로 곡선, 다음 줄이면 아래로 내려가 건너가는 꺾인 선. 앞 노드가 끝났으면 진한 선.
import { useCallback, useEffect, useId, useLayoutEffect, useState, type ReactNode, type RefObject } from 'react'
import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import { useIsMobile } from '@/lib/use-mobile-breakpoint'
// 클래스는 합치기만 한다 — '@/lib/utils' cn(tailwind-merge)은 글자 단계(text-title·text-label…)를 글자 색과 같은 무리로 보고 지운다
import { clsx as cn } from 'clsx'

type Edge = { d: string; from: [number, number]; to: [number, number]; done: boolean }

export function FlowEdges({ containerRef, version }: { containerRef: RefObject<HTMLDivElement | null>; version: string }) {
  const [edges, setEdges] = useState<Edge[]>([])
  const [size, setSize] = useState({ width: 0, height: 0 })
  const measure = useCallback(() => {
    const container = containerRef.current
    if (!container) return
    const box = container.getBoundingClientRect()
    const nodes = [...container.querySelectorAll<HTMLElement>('[data-flow-node]')].map((node) => {
      const r = node.getBoundingClientRect()
      return { left: r.left - box.left, right: r.right - box.left, top: r.top - box.top, bottom: r.bottom - box.top, done: node.dataset.flowState === 'done' }
    })
    const next: Edge[] = []
    for (let i = 0; i < nodes.length - 1; i += 1) {
      const a = nodes[i]
      const b = nodes[i + 1]
      const sameRow = Math.abs(a.top - b.top) < 8 && b.left > a.right
      if (sameRow) {
        const y = a.top + 28
        const dx = (b.left - a.right) / 2
        next.push({ d: `M ${a.right} ${y} C ${a.right + dx} ${y}, ${b.left - dx} ${y}, ${b.left} ${y}`, from: [a.right, y], to: [b.left, y], done: a.done })
        continue
      }
      const x1 = (a.left + a.right) / 2
      const x2 = b.right - b.left > (a.right - a.left) * 1.5 ? x1 : (b.left + b.right) / 2
      const midY = (a.bottom + b.top) / 2
      if (Math.abs(x1 - x2) < 2) {
        next.push({ d: `M ${x1} ${a.bottom} V ${b.top}`, from: [x1, a.bottom], to: [x1, b.top], done: a.done })
        continue
      }
      const r = Math.min(10, Math.abs(x1 - x2) / 2, (b.top - a.bottom) / 2)
      const dir = x2 < x1 ? -1 : 1
      next.push({
        d: `M ${x1} ${a.bottom} V ${midY - r} Q ${x1} ${midY} ${x1 + dir * r} ${midY} H ${x2 - dir * r} Q ${x2} ${midY} ${x2} ${midY + r} V ${b.top}`,
        from: [x1, a.bottom],
        to: [x2, b.top],
        done: a.done,
      })
    }
    setEdges(next)
    setSize({ width: box.width, height: box.height })
  }, [containerRef])
  useLayoutEffect(() => { measure() }, [measure, version])
  useEffect(() => {
    const container = containerRef.current
    if (!container || typeof ResizeObserver === 'undefined') return undefined
    const observer = new ResizeObserver(() => measure())
    observer.observe(container)
    container.querySelectorAll('[data-flow-node]').forEach((node) => observer.observe(node))
    return () => observer.disconnect()
  }, [containerRef, measure, version])
  return (
    <svg className="orfa-flow-edges" width={size.width} height={size.height} aria-hidden="true">
      {edges.map((edge, index) => (
        <g key={index} data-done={edge.done || undefined}>
          <path className="orfa-flow-edge" d={edge.d} />
          <circle className="orfa-flow-port" cx={edge.from[0]} cy={edge.from[1]} r={4} />
          <circle className="orfa-flow-port" cx={edge.to[0]} cy={edge.to[1]} r={4} />
        </g>
      ))}
    </svg>
  )
}

/**
 * 노드 하나 — 머리(아이콘·번호·이름) · 설정 · 결과 한 덩어리.
 * done이면 아이콘이 남색 + 체크, 아니면 회색(앞 노드가 아직이거나 이 노드 입력이 필요).
 * foldOnMobile: 휴대폰에서 결과가 나온 뒤엔 설정 칸을 접고 머리에 '바꾸기'만 둔다(④~⑥ 기본값을 대부분 그대로 써서
 * 설정 칸이 ⑦ 준비할 것을 화면 세 개 아래로 밀어냈다 — 2026-11).
 */
export function FlowNode({ id, step, title, icon: Icon, done, hint, children, result, wide, busy, foldOnMobile }: {
  id?: string
  step: number
  title: string
  icon: LucideIcon
  done: boolean
  /** 머리 오른쪽 작은 글(출처·단위 등) */
  hint?: ReactNode
  children?: ReactNode
  result: ReactNode
  wide?: boolean
  busy?: boolean
  foldOnMobile?: boolean
}) {
  const isMobile = useIsMobile()
  const [open, setOpen] = useState(false)
  const settingsId = useId()
  const fold = Boolean(foldOnMobile && isMobile && done && children)
  const showSettings = Boolean(children) && (!fold || open)
  return (
    <section
      id={id}
      data-flow-node
      data-flow-state={done ? 'done' : 'wait'}
      aria-label={`${step}단계 ${title}`}
      aria-busy={busy || undefined}
      className={cn('relative z-[1] flex min-w-0 scroll-mt-4 focus-within:z-20 flex-col rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]', wide && 'col-span-full')}
    >
      <header className="flex h-14 items-center gap-2.5 border-b border-border px-4">
        <span
          aria-hidden="true"
          className={cn('relative grid size-7 shrink-0 place-items-center rounded-md transition-[background-color,color] duration-200', done ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}
        >
          <Icon className="size-4" strokeWidth={2} />
          {done ? (
            <span className="absolute -right-1.5 -top-1.5 grid size-4 place-items-center rounded-full bg-success text-white ring-2 ring-card">
              <Check className="size-2.5" strokeWidth={3.5} />
            </span>
          ) : null}
        </span>
        {/* id가 있는 노드(⑦)는 '⑦ 준비할 것' 단추가 제목으로 포커스를 옮길 수 있게 tabIndex=-1 */}
        <h2 id={id ? `${id}-title` : undefined} tabIndex={id ? -1 : undefined} className="min-w-0 flex-1 truncate text-subheading text-foreground">
          <span className="mr-1.5 font-medium text-muted-foreground tabular-nums">{step}</span>{title}
        </h2>
        {hint && !fold ? <span className="shrink-0 text-label font-normal text-muted-foreground">{hint}</span> : null}
        {fold ? (
          <button type="button" aria-expanded={open} aria-controls={settingsId} onClick={() => setOpen((v) => !v)}
            className="-mr-2 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-md px-2 text-label text-primary hover:bg-muted">
            {open ? '접기' : '바꾸기'}
            <ChevronDown className={cn('size-4 transition-transform duration-150', open && 'rotate-180')} aria-hidden="true" />
            <span className="sr-only">{title} 설정</span>
          </button>
        ) : null}
      </header>
      {showSettings ? <div id={settingsId} className="grid gap-3 border-b border-border px-4 py-3.5">{children}</div> : null}
      <div role="status" aria-live="polite" className={cn('grid flex-1 gap-1 px-4 pb-4 pt-3', children ? 'content-end' : 'content-start')}>
        {result}
      </div>
    </section>
  )
}

/** 노드 안 설정 한 칸 — 이름표 + 입력 */
export function FlowField({ label, htmlFor, children, aside }: { label: ReactNode; htmlFor?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid min-w-0 gap-1.5">
      <div className="flex min-h-5 items-center justify-between gap-2">
        {htmlFor ? <label htmlFor={htmlFor} className="text-label text-muted-foreground">{label}</label> : <span className="text-label text-muted-foreground">{label}</span>}
        {aside}
      </div>
      {children}
    </div>
  )
}

/** 결과의 큰 값 한 줄 */
export function FlowValue({ children }: { children: ReactNode }) {
  return <p className="text-heading tabular-nums text-foreground">{children}</p>
}

/** 결과의 보조 글 */
export function FlowNote({ children, className }: { children: ReactNode; className?: string }) {
  return <p className={cn('text-label font-normal text-muted-foreground', className)}>{children}</p>
}

/** 앞 노드가 아직일 때 결과 자리 */
export function FlowWaiting({ children }: { children: ReactNode }) {
  return <p className="text-body text-muted-foreground">{children}</p>
}

const NUTRIENT_HEAD = ['질소', '인산', '칼리'] as const

/** 질소·인산·칼리 작은 표 — 처방·퇴비·복합비료 노드가 같은 모양으로 쓴다 */
export function NutrientTable({ caption, unit = 'kg', rows }: {
  caption: string
  unit?: string
  rows: { label: ReactNode; values: (number | null)[]; strong?: boolean }[]
}) {
  const f = (v: number | null) => (v === null ? '–' : v.toLocaleString('ko-KR', { maximumFractionDigits: Math.abs(v) >= 100 ? 1 : 2 }))
  return (
    <table className="w-full tabular-nums">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="text-label text-muted-foreground">
          <th scope="col" className="pb-1 text-left font-medium">{unit}</th>
          {NUTRIENT_HEAD.map((name) => <th key={name} scope="col" className="pb-1 text-right font-medium">{name}</th>)}
        </tr>
      </thead>
      <tbody className="text-body text-foreground">
        {rows.map((row, index) => (
          <tr key={index} className={cn('border-t', row.strong ? 'border-border font-semibold' : 'border-border/70')}>
            <th scope="row" className={cn('py-1 pr-2 text-left', row.strong ? 'font-semibold text-foreground' : 'font-normal text-subtle')}>{row.label}</th>
            {row.values.map((value, i) => <td key={i} className="py-1 text-right">{f(value)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
