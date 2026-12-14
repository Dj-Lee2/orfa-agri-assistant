// 필지 대시보드 부품 — 판매자 관리 화면처럼 '숫자 칸 줄 + 칸 나눈 위젯'.
import { useMemo, useState, type ReactNode } from 'react'
import { Check, Search } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { useCropSearch } from '@/components/dashboard/fertilizer/use-fertilizer-flow'
import { useMeasuredWidth } from '@/lib/use-measured-width'
import { cn } from '@/lib/utils'
import { shortDate, wonText, type ParcelCrop } from '@/lib/parcel-dashboard'

/** 맨 위 숫자 칸 하나 — 이름표 · 큰 값 · 아래 한 줄 */
export function KpiTile({ label, value, unit, sub, subTone, muted, icon }: {
  label: string
  value: ReactNode
  unit?: string
  sub?: ReactNode
  subTone?: 'up' | 'down' | 'caution'
  muted?: boolean
  icon?: ReactNode
}) {
  return (
    <div data-ui="kpi" className="min-w-0 rounded-xl border border-border bg-card p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
      <p className="flex items-center gap-1.5 text-label text-muted-foreground">
        {icon ? <span aria-hidden="true" className="[&_svg]:size-4">{icon}</span> : null}
        {label}
      </p>
      <p className={cn('mt-1.5 truncate text-heading tabular-nums', muted ? 'font-medium text-muted-foreground' : 'text-foreground')}>
        {value}
        {unit ? <span className="ml-1 text-label font-normal text-muted-foreground">{unit}</span> : null}
      </p>
      {sub ? (
        <p
          className={cn(
            'mt-1 line-clamp-2 text-label',
            subTone === 'up' && 'text-[var(--orfa-price-up)]',
            subTone === 'down' && 'text-[var(--orfa-price-down)]',
            subTone === 'caution' && 'text-caution',
            !subTone && 'text-muted-foreground',
          )}
        >
          {sub}
        </p>
      ) : null}
    </div>
  )
}

/** 위젯 칸 — 제목 줄(오른쪽에 작은 행동) + 내용. 카드 한 겹. */
export function Panel({ title, aside, children, className, label }: { title: string; aside?: ReactNode; children: ReactNode; className?: string; label?: string }) {
  return (
    <section aria-label={label ?? title} className={cn('flex min-w-0 flex-col rounded-xl border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]', className)}>
      <div className="flex min-h-12 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-border px-4 py-2">
        <h2 className="whitespace-nowrap text-subheading text-foreground">{title}</h2>
        {aside ? <div className="flex shrink-0 items-center gap-2">{aside}</div> : null}
      </div>
      <div className="min-w-0 flex-1 p-4">{children}</div>
    </section>
  )
}

/** 위젯 안 '아직 없음' 안내 — 흐린 글 + 할 일 단추 하나 */
export function PanelEmpty({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex h-full min-h-28 flex-col items-start justify-center gap-3 text-body text-muted-foreground">
      <p>{children}</p>
      {action}
    </div>
  )
}

const QUICK_CROPS = ['벼(일반답)', '고추(노지)', '마늘', '양파', '배추(노지)', '무(노지)', '감자(남부,봄재배)', '고구마', '콩', '대파(노지)', '토마토(시설)', '딸기(시설)']

/** 작물 등록 창 — 흙토람 작물 496종에서 고른다(비료 처방 작물 코드와 같다) */
export function CropPickerDialog({ open, onOpenChange, current, onPick }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  current: ParcelCrop | null
  onPick: (crop: ParcelCrop) => void
}) {
  const [query, setQuery] = useState('')
  const search = useCropSearch(query.trim())
  const items = query.trim() ? search.items : []
  return (
    <Dialog open={open} onOpenChange={(next) => { onOpenChange(next); if (!next) setQuery('') }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>작물 등록</DialogTitle>
          <DialogDescription>이 필지에 키우는 작물을 고르면 비료 처방과 시세가 그 작물로 바뀝니다.</DialogDescription>
        </DialogHeader>
        <label className="relative block">
          <span className="sr-only">작물 이름</span>
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="작물 이름 (예: 고추, 마늘)"
            className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-body outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        <div className="max-h-[50dvh] min-h-40 overflow-y-auto">
          {query.trim() ? (
            search.searching ? <p className="py-3 text-label text-muted-foreground">찾는 중…</p>
              : search.failed ? <p className="py-3 text-label text-muted-foreground">작물 목록을 불러오지 못했습니다.</p>
              : items.length ? (
                <ul className="divide-y divide-border">
                  {items.slice(0, 40).map((item) => (
                    <li key={item.code}>
                      <button
                        type="button"
                        onClick={() => onPick({ code: item.code, name: item.name, category: item.category, price: null })}
                        className="flex min-h-11 w-full items-center justify-between gap-3 px-2 py-2 text-left text-body hover:bg-muted"
                      >
                        <span className="min-w-0">
                          <span className="text-foreground">{item.name}</span>
                          <span className="ml-2 text-label text-muted-foreground">{item.category}</span>
                        </span>
                        {current?.code === item.code ? <Check aria-label="지금 작물" className="size-4 text-primary" /> : null}
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <p className="py-3 text-label text-muted-foreground">맞는 작물이 없습니다.</p>
          ) : (
            <div>
              <p className="mb-2 text-label text-muted-foreground">자주 키우는 작물</p>
              <div className="flex flex-wrap gap-2">
                {QUICK_CROPS.map((name) => (
                  <button
                    key={name}
                    type="button"
                    onClick={() => setQuery(name.replace(/\(.*$/, ''))}
                    className="orfa-press h-9 rounded-lg border border-border bg-background px-3 text-label text-foreground hover:bg-muted max-md:h-11"
                  >
                    {name.replace(/\(.*$/, '')}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

/** 시세 선 그래프 — 서울 소매 평균 일별(검정 선) + 마지막 값 점 */
export function PriceLineChart({ points, unit }: { points: { date: string; price: number }[]; unit: string }) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(640)
  const height = 220
  const pad = { l: 64, r: 16, t: 12, b: 28 }
  const data = useMemo(() => points.filter((p) => p.price > 0).sort((a, b) => a.date.localeCompare(b.date)), [points])
  const [hover, setHover] = useState<number | null>(null)
  if (data.length < 2) return <PanelEmpty>그릴 만큼 쌓인 시세가 없습니다.</PanelEmpty>
  const prices = data.map((p) => p.price)
  const lo = Math.min(...prices)
  const hi = Math.max(...prices)
  const span = Math.max(hi - lo, hi * 0.04)
  const step = niceStep(span / 4)
  const yMin = Math.floor((lo - span * 0.03) / step) * step
  const yMax = Math.ceil((hi + span * 0.03) / step) * step
  const ticks: number[] = []
  for (let v = yMin; v <= yMax + 1e-9; v += step) ticks.push(v)
  const w = Math.max(width, 260)
  const x = (i: number) => pad.l + (i / (data.length - 1)) * (w - pad.l - pad.r)
  const y = (v: number) => pad.t + (1 - (v - yMin) / (yMax - yMin || 1)) * (height - pad.t - pad.b)
  const path = data.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.price).toFixed(1)}`).join('')
  const monthTicks = data.map((p, i) => ({ p, i })).filter(({ p, i }) => i === 0 || p.date.slice(5, 7) !== data[i - 1].date.slice(5, 7))
  const shown = hover ?? data.length - 1
  const pt = data[shown]
  return (
    <div ref={ref} className="relative [contain:inline-size]">
      <svg
        width={w}
        height={height}
        role="img"
        aria-label={`최근 ${data.length}일 시세, ${shortDate(data[0].date)} ${wonText(data[0].price)}에서 ${shortDate(data.at(-1)!.date)} ${wonText(data.at(-1)!.price)}`}
        onPointerMove={(event) => {
          if (event.pointerType === 'touch') return
          const box = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
          const rel = (event.clientX - box.left - pad.l) / (w - pad.l - pad.r)
          setHover(Math.max(0, Math.min(data.length - 1, Math.round(rel * (data.length - 1)))))
        }}
        onPointerLeave={() => setHover(null)}
        className="block"
      >
        {ticks.map((t) => (
          <g key={t}>
            <line x1={pad.l} x2={w - pad.r} y1={y(t)} y2={y(t)} style={{ stroke: 'var(--border)' }} />
            <text x={pad.l - 8} y={y(t)} textAnchor="end" dominantBaseline="middle" style={{ fill: 'var(--muted-foreground)', fontSize: 14 }}>
              {Math.round(t).toLocaleString('ko-KR')}
            </text>
          </g>
        ))}
        {monthTicks.map(({ p, i }) => (
          <text key={p.date} x={x(i)} y={height - 8} textAnchor={i === 0 ? 'start' : 'middle'} style={{ fill: 'var(--muted-foreground)', fontSize: 14 }}>
            {Number(p.date.slice(5, 7))}월
          </text>
        ))}
        <path d={path} fill="none" style={{ stroke: 'var(--foreground)' }} strokeWidth={2} strokeLinejoin="round" />
        {hover != null ? <line x1={x(shown)} x2={x(shown)} y1={pad.t} y2={height - pad.b} style={{ stroke: 'var(--border)' }} strokeDasharray="3 3" /> : null}
        <circle cx={x(shown)} cy={y(pt.price)} r={4} style={{ fill: 'var(--orfa-brand)' }} />
      </svg>
      <p className="mt-1 text-label text-muted-foreground tabular-nums" aria-live="polite">
        {shortDate(pt.date)} · <span className="text-foreground">{wonText(pt.price)}</span> / {unit}
      </p>
    </div>
  )
}

function niceStep(raw: number) {
  const p = 10 ** Math.floor(Math.log10(Math.max(raw, 1)))
  const m = raw / p
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p
}
