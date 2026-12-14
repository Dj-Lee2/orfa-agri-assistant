// 기간 기상 그래프(화면) — 위 칸 보기 '기온': 강수량 막대(오른쪽 눈금) + 최고~최저 띠 + 평균 기온 굵은 선(왼쪽 눈금),
// 평년 최고~최저는 회색 띠·평년 평균은 점선. 보기 '평년 편차': 평균 기온 − 평년 평균 막대 + 아래 강수 막대.
// 아래 칸(켰을 때만): 적산온도(왼쪽 ℃·일)·누적 강수량(오른쪽 mm). 두 칸은 가로축과 가리키는 날을 함께 쓴다.
// 좌표는 lib/weather-period-chart(그림 내보내기와 같은 계산). 가리키거나 ←→로 날짜·구간 값을 본다.
// 칸마다 위에 범례(켠 항목의 선 하나하나 — 평년은 최고·최저 두 선)를 붙인다.
import { useState, type KeyboardEvent, type PointerEvent } from 'react'
import { chartTipPlacement } from '@/lib/chart-tip'
import { useMeasuredWidth } from '@/lib/use-measured-width'
import { anomalyGeometry, anomalyOf, chartGeometry, cumGeometry, cumOn, SERIES_TOKEN, type ChartView, type LegendItem, type Pad, type SeriesOn } from '@/lib/weather-period-chart'
import type { GddBase, PeriodBucket, PeriodUnit } from '@/lib/weather-period'

const v = (token: string) => `var(${token})`
// 평년 평균 점선 둘레의 얇은 흰 테두리 — 검정 평균 기온 선·띠와 겹쳐도 끊겨 보이게(2026-10 형님 요청)
const NORMAL_AVG_HALO = 'drop-shadow(0 0 1px #fff) drop-shadow(0 0 1px #fff)'
const fmt = (n: number | null, unit: string) => (n == null ? '결측' : `${n.toLocaleString('ko-KR')}${unit}`)
const tick = (n: number) => n.toLocaleString('ko-KR')

function rangeLabel(b: PeriodBucket, unit: PeriodUnit) {
  if (unit === 'day') return b.start
  return `${b.label} (${b.start.slice(5).replace('-', '/')}~${b.end.slice(5).replace('-', '/')})`
}

function XAxis({ ticks, x, band, bottom, pad, width, monthEdge }: { ticks: { i: number; label: string }[]; x: (i: number) => number; band: number; bottom: number; pad: Pad; width: number; monthEdge: boolean }) {
  return (
    <>
      <line x1={pad.left} x2={width - pad.right} y1={bottom} y2={bottom} style={{ stroke: v('--orfa-line-strong') }} />
      {ticks.map((t) => {
        const px = monthEdge ? x(t.i) - band / 2 : x(t.i)
        return (
          <g key={`x${t.i}`}>
            <line x1={px} x2={px} y1={bottom} y2={bottom + 4} style={{ stroke: v('--orfa-line-strong') }} />
            <text x={px} y={bottom + 18} textAnchor={monthEdge ? 'start' : 'middle'} dx={monthEdge ? 2 : 0} style={{ fill: v('--orfa-muted'), fontSize: 14 }}>{t.label}</text>
          </g>
        )
      })}
    </>
  )
}

/** 범례 표시 — 그래프의 막대·선과 같은 색·굵기·점선(평년 점선은 그래프처럼 조금 흐리게) */
export function LegendMarkIcon({ item }: { item: LegendItem }) {
  const color = v(SERIES_TOKEN[item.color])
  if (item.mark === 'area')
    return item.color === 'normal'
      ? <span aria-hidden="true" className="inline-block h-3 w-5 shrink-0 rounded-[3px]" style={{ backgroundColor: 'color-mix(in oklab, var(--orfa-muted) 24%, transparent)' }} />
      : <span aria-hidden="true" className="inline-block h-3 w-5 shrink-0 border-y" style={{ backgroundColor: 'color-mix(in oklab, var(--orfa-sun) 22%, transparent)', borderTopColor: v('--orfa-sun'), borderBottomColor: v('--orfa-rain') }} />
  if (item.mark === 'bar') return <span aria-hidden="true" className="inline-block size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: color }} />
  if (item.mark === 'dash' || item.mark === 'dot')
    return <span aria-hidden="true" className={item.mark === 'dash' ? 'inline-block h-0 w-5 shrink-0 border-t-2 border-dashed' : 'inline-block h-0 w-5 shrink-0 border-t-2 border-dotted'} style={{ borderColor: color, opacity: item.mark === 'dash' ? 0.8 : 1 }} />
  return <span aria-hidden="true" className={item.mark === 'thick' ? 'inline-block h-[3px] w-5 shrink-0 rounded-full' : 'inline-block h-0.5 w-5 shrink-0 rounded-full'} style={{ backgroundColor: color }} />
}

function ChartLegend({ items, label }: { items: LegendItem[]; label: string }) {
  if (!items.length) return null
  return (
    <ul aria-label={label} data-chart-legend="" className="m-0 flex list-none flex-wrap items-center gap-x-4 gap-y-1 p-0 pb-2 pl-1 text-label text-muted-foreground">
      {items.map((item) => (
        <li key={item.id} data-legend={item.id} className="inline-flex items-center gap-1.5">
          <LegendMarkIcon item={item} />
          {item.label}
        </li>
      ))}
    </ul>
  )
}

export default function PeriodChart({ buckets, unit, on, height: baseHeight, base, legend = [], view = 'temp' }: { buckets: PeriodBucket[]; unit: PeriodUnit; on: SeriesOn; height: number; base: GddBase; legend?: LegendItem[]; view?: ChartView }) {
  const [boxRef, width] = useMeasuredWidth<HTMLDivElement>(640)
  const [hover, setHover] = useState<number | null>(null)
  const narrow = width < 520
  const pad = { top: 26, right: narrow ? 38 : 48, bottom: 26, left: narrow ? 38 : 48 }
  // 평년 편차는 아래에 강수 칸을 따로 두므로 조금 높게
  const height = view === 'anomaly' && on.rain ? Math.round(baseHeight * 1.25) : baseHeight
  const g = chartGeometry(buckets, unit, on, width, height, pad)
  const a = view === 'anomaly' ? anomalyGeometry(buckets, unit, on, width, height, pad) : null
  const plotBottom = height - pad.bottom
  const monthEdge = unit === 'day' && buckets.length > 62
  const showCum = cumOn(on)
  const cumH = Math.round(height * 0.62)
  const c = showCum ? cumGeometry(buckets, unit, on, width, cumH, pad) : null

  const pick = (event: PointerEvent<SVGRectElement>) => {
    const rect = event.currentTarget.getBoundingClientRect()
    const i = Math.floor((event.clientX - rect.left) / g.band)
    setHover(Math.max(0, Math.min(buckets.length - 1, i)))
  }
  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return
    event.preventDefault()
    const last = buckets.length - 1
    setHover((cur) => {
      if (event.key === 'Home') return 0
      if (event.key === 'End') return last
      const step = event.shiftKey ? (unit === 'day' ? 7 : 3) : 1
      const start = cur ?? (event.key === 'ArrowLeft' ? last + 1 : -1)
      return Math.max(0, Math.min(last, start + (event.key === 'ArrowLeft' ? -step : step)))
    })
  }
  const b = hover != null ? buckets[hover] : null
  const tip = b && hover != null ? chartTipPlacement(g.x(hover), width, narrow ? 100 : 120) : null
  const hitRect = (top: number, bottom: number) => (
    <rect
      x={pad.left}
      y={top}
      width={Math.max(0, width - pad.left - pad.right)}
      height={Math.max(0, bottom - top)}
      fill="transparent"
      data-hit=""
      onPointerMove={pick}
      onPointerDown={pick}
      onPointerLeave={(e) => { if (e.pointerType !== 'touch') setHover(null) }}
    />
  )
  const hoverBand = (top: number, bottom: number) =>
    hover != null ? <rect x={g.x(hover) - g.band / 2} y={top} width={Math.max(1, g.band)} height={bottom - top} style={{ fill: v('--orfa-brand-soft') }} /> : null

  return (
    <div
      ref={boxRef}
      className="relative [contain:inline-size] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
      tabIndex={0}
      role="group"
      aria-label="기간 기온·강수량 그래프 — 좌우 화살표로 날짜별 값을 봅니다"
      onKeyDown={onKey}
      onBlur={() => setHover(null)}
    >
      <ChartLegend items={legend.filter((x) => x.panel === 'main')} label="범례" />
      <svg width={width} height={height} className="block" aria-hidden="true">
        {a ? (
          <>
            {/* 위 칸: 평년 편차(평균 기온 − 평년 평균), 아래: 강수 */}
            {a.aTicks.map((t) => (
              <g key={`a${t}`}>
                <line x1={pad.left} x2={width - pad.right} y1={a.yA(t)} y2={a.yA(t)} style={{ stroke: v('--orfa-line') }} strokeWidth={1} />
                <text x={pad.left - 6} y={a.yA(t) + 4} textAnchor="end" className="tabular-nums" style={{ fill: v('--orfa-muted'), fontSize: 14 }}>{t > 0 ? `+${t}` : t}</text>
              </g>
            ))}
            <text x={2} y={12} style={{ fill: v('--orfa-muted'), fontSize: 14 }}>평년 기온과의 차(℃)</text>
            {hoverBand(pad.top, plotBottom)}
            <line x1={pad.left} x2={width - pad.right} y1={a.yA(0)} y2={a.yA(0)} style={{ stroke: v('--orfa-ink') }} strokeWidth={1} />
            {a.bars.map((bar) => (
              <rect key={`ab${bar.i}`} data-series={bar.warm ? 'warm' : 'cold'} x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx={bar.w > 6 ? 2 : 0} style={{ fill: v(bar.warm ? SERIES_TOKEN.tmax : SERIES_TOKEN.tmin), opacity: 0.85 }} />
            ))}
            {!a.has ? <text x={width / 2} y={(pad.top + a.split) / 2} textAnchor="middle" style={{ fill: v('--orfa-muted'), fontSize: 14 }}>이 지점은 평년 기온이 없어 편차를 그릴 수 없습니다</text> : null}
            {on.rain ? (
              <>
                <line x1={pad.left} x2={width - pad.right} y1={a.split} y2={a.split} style={{ stroke: v('--orfa-line-strong') }} />
                {a.rTicks.map((t) => (
                  <g key={`ar${t}`}>
                    <line x1={pad.left} x2={width - pad.right} y1={a.yR(t)} y2={a.yR(t)} style={{ stroke: v('--orfa-line') }} strokeWidth={1} />
                    <text x={pad.left - 6} y={a.yR(t) + 4} textAnchor="end" className="tabular-nums" style={{ fill: v('--orfa-rain'), fontSize: 14 }}>{t}</text>
                  </g>
                ))}
                <text x={2} y={a.rainTop - 8} style={{ fill: v('--orfa-rain'), fontSize: 14 }}>강수량(mm)</text>
                {a.rainBars.map((bar) => (
                  <rect key={`ar${bar.i}`} data-series="rain" x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx={bar.w > 6 ? 2 : 0} style={{ fill: v(SERIES_TOKEN.rain) }} />
                ))}
              </>
            ) : null}
          </>
        ) : (
          <>
            {/* 위 칸: 기온 띠·선 + 강수 막대 */}
            {g.tempTicks.map((t) => (
              <g key={`t${t}`}>
                <line x1={pad.left} x2={width - pad.right} y1={g.yTemp(t)} y2={g.yTemp(t)} style={{ stroke: v('--orfa-line') }} strokeWidth={1} />
                <text x={pad.left - 6} y={g.yTemp(t) + 4} textAnchor="end" className="tabular-nums" style={{ fill: v('--orfa-muted'), fontSize: 14 }}>{t}</text>
              </g>
            ))}
            {on.rain ? g.rainTicks.map((r) => (
              <text key={`r${r}`} x={width - pad.right + 6} y={g.yRain(r) + 4} className="tabular-nums" style={{ fill: v('--orfa-rain'), fontSize: 14 }}>{r}</text>
            )) : null}
            <text x={2} y={12} style={{ fill: v('--orfa-muted'), fontSize: 14 }}>기온(℃)</text>
            {on.rain ? <text x={width - 2} y={12} textAnchor="end" style={{ fill: v('--orfa-rain'), fontSize: 14 }}>강수량(mm)</text> : null}
            {hoverBand(pad.top, plotBottom)}
            {g.areas.normal ? <path data-series="normal" d={g.areas.normal} style={{ fill: v(SERIES_TOKEN.normal), opacity: 0.14 }} /> : null}
            {g.bars.map((bar) => (
              <rect key={bar.i} data-series="rain" x={bar.x} y={bar.y} width={bar.w} height={bar.h} rx={bar.w > 6 ? 2 : 0} style={{ fill: v(SERIES_TOKEN.rain), opacity: 0.8 }} />
            ))}
            {g.areas.temp ? (
              <>
                <path data-series="tempBand" d={g.areas.temp} style={{ fill: v(SERIES_TOKEN.tmax), opacity: 0.16 }} />
                <path data-series="tmax" d={g.paths.tmax} fill="none" strokeWidth={0.75} style={{ stroke: v(SERIES_TOKEN.tmax), opacity: 0.6 }} />
                <path data-series="tmin" d={g.paths.tmin} fill="none" strokeWidth={0.75} style={{ stroke: v(SERIES_TOKEN.tmin), opacity: 0.5 }} />
              </>
            ) : (
              <>
                {g.paths.tmax ? <path data-series="tmax" d={g.paths.tmax} fill="none" strokeWidth={1.5} strokeLinejoin="round" style={{ stroke: v(SERIES_TOKEN.tmax) }} /> : null}
                {g.paths.tmin ? <path data-series="tmin" d={g.paths.tmin} fill="none" strokeWidth={1.5} strokeLinejoin="round" style={{ stroke: v(SERIES_TOKEN.tmin) }} /> : null}
              </>
            )}
            {g.paths.prevTavg ? <path data-series="prev" d={g.paths.prevTavg} fill="none" strokeWidth={1.75} strokeDasharray="3 4" strokeLinejoin="round" style={{ stroke: v(SERIES_TOKEN.prev) }} /> : null}
            {g.paths.tavg ? <path data-series="tavg" d={g.paths.tavg} fill="none" strokeLinejoin="round" style={{ stroke: v(SERIES_TOKEN.tavg), strokeWidth: v('--orfa-chart-tavg-width') }} /> : null}
            {/* 평년 평균은 평균 기온 선 위에 — 겹쳐도 점선이 보이게 */}
            {g.paths.normalAvg ? <path data-series="normalAvg" d={g.paths.normalAvg} fill="none" strokeWidth={2} strokeDasharray="6 4" style={{ stroke: v(SERIES_TOKEN.normalAvg), opacity: 0.95, filter: NORMAL_AVG_HALO }} /> : null}
          </>
        )}
        <XAxis ticks={g.xTicks} x={g.x} band={g.band} bottom={plotBottom} pad={pad} width={width} monthEdge={monthEdge} />
        {hitRect(pad.top, plotBottom)}
      </svg>

      {/* 아래 칸: 적산온도·누적 강수 */}
      {c ? (
        <>
          <div className="h-2" />
          <ChartLegend items={legend.filter((x) => x.panel === 'cum')} label="아래 칸 범례" />
          <svg width={width} height={cumH} className="block" aria-hidden="true">
            {c.leftTicks.map((t) => (
              <g key={`l${t}`}>
                <line x1={pad.left} x2={width - pad.right} y1={c.yLeft(t)} y2={c.yLeft(t)} style={{ stroke: v('--orfa-line') }} strokeWidth={1} />
                <text x={pad.left - 6} y={c.yLeft(t) + 4} textAnchor="end" className="tabular-nums" style={{ fill: v(SERIES_TOKEN[c.left]), fontSize: 14 }}>{tick(t)}</text>
              </g>
            ))}
            {c.right ? c.rightTicks.map((r) => (
              <text key={`rc${r}`} x={width - pad.right + 6} y={c.yRight(r) + 4} className="tabular-nums" style={{ fill: v(SERIES_TOKEN.rainCum), fontSize: 14 }}>{tick(r)}</text>
            )) : null}
            <text x={2} y={12} style={{ fill: v(SERIES_TOKEN[c.left]), fontSize: 14 }}>{c.left === 'gdd' ? `적산온도(℃·일, 기준 ${base}℃)` : '누적 강수량(mm)'}</text>
            {c.right ? <text x={width - 2} y={12} textAnchor="end" style={{ fill: v(SERIES_TOKEN.rainCum), fontSize: 14 }}>누적 강수량(mm)</text> : null}
            {hoverBand(pad.top, cumH - pad.bottom)}
            {c.paths.prevRainCum ? <path data-series="prev" d={c.paths.prevRainCum} fill="none" strokeWidth={1.5} strokeDasharray="3 4" style={{ stroke: v(SERIES_TOKEN.rainCum), opacity: 0.75 }} /> : null}
            {c.paths.prevGdd ? <path data-series="prev" d={c.paths.prevGdd} fill="none" strokeWidth={1.75} strokeDasharray="3 4" style={{ stroke: v(SERIES_TOKEN.gdd), opacity: 0.75 }} /> : null}
            {c.paths.rainCum ? <path data-series="rainCum" d={c.paths.rainCum} fill="none" strokeWidth={1.75} strokeLinejoin="round" style={{ stroke: v(SERIES_TOKEN.rainCum) }} /> : null}
            {c.paths.gdd ? <path data-series="gdd" d={c.paths.gdd} fill="none" strokeWidth={2.25} strokeLinejoin="round" style={{ stroke: v(SERIES_TOKEN.gdd) }} /> : null}
            <XAxis ticks={c.xTicks} x={c.x} band={c.band} bottom={cumH - pad.bottom} pad={pad} width={width} monthEdge={monthEdge} />
            {hitRect(pad.top, cumH - pad.bottom)}
          </svg>
        </>
      ) : null}
      {b && tip ? (
        <div
          role="status"
          className="pointer-events-none absolute z-10 w-max min-w-[11rem] -translate-x-1/2 rounded-lg border border-border bg-background px-3 py-2 text-label shadow-sm"
          style={{ left: tip.left, top: 0 }}
        >
          <p className="font-semibold text-foreground">{rangeLabel(b, unit)}</p>
          <dl className="mt-1 grid grid-cols-[auto_auto] gap-x-3 tabular-nums">
            <dt className="text-muted-foreground">최고·평균·최저</dt>
            <dd className="text-right text-foreground">{fmt(b.tmax, '°')} · {fmt(b.tavg, '°')} · {fmt(b.tmin, '°')}</dd>
            <dt className="text-muted-foreground">{unit === 'day' ? '강수량' : '강수량 합'}</dt>
            <dd className="text-right text-foreground">{fmt(b.rain, 'mm')}{b.rainMissing && b.rain != null ? ` (결측 ${b.rainMissing}일)` : ''}</dd>
            {on.normal && b.normalMax != null ? (
              <>
                <dt className="text-muted-foreground">평년 최고·최저</dt>
                <dd className="text-right text-foreground">{b.normalMax}° · {b.normalMin}°</dd>
              </>
            ) : null}
            {view === 'anomaly' && anomalyOf(b) != null ? (
              <>
                <dt className="text-muted-foreground">평년 기온과의 차</dt>
                <dd className="text-right text-foreground">{(anomalyOf(b) as number) > 0 ? '+' : ''}{anomalyOf(b)}° (평년 {b.normalAvg}°)</dd>
              </>
            ) : null}
            {on.normalAvg && view !== 'anomaly' && b.normalAvg != null ? (
              <>
                <dt className="text-muted-foreground">평년 기온</dt>
                <dd className="text-right text-foreground">{b.normalAvg}°</dd>
              </>
            ) : null}
            {on.gdd ? (
              <>
                <dt className="text-muted-foreground">적산온도</dt>
                <dd className="text-right text-foreground">{fmt(b.gdd, '℃·일')}</dd>
              </>
            ) : null}
            {on.rainCum ? (
              <>
                <dt className="text-muted-foreground">누적 강수량</dt>
                <dd className="text-right text-foreground">{fmt(b.rainCum, 'mm')}</dd>
              </>
            ) : null}
            {on.prev && b.prev ? (
              <>
                <dt className="col-span-2 mt-1 border-t border-border pt-1 font-semibold text-foreground">작년 같은 {unit === 'day' ? '날' : '구간'}</dt>
                <dt className="text-muted-foreground">평균 기온 · {unit === 'day' ? '강수량' : '강수량 합'}</dt>
                <dd className="text-right text-foreground">{fmt(b.prev.tavg, '°')} · {fmt(b.prev.rain, 'mm')}</dd>
                {on.gdd ? (
                  <>
                    <dt className="text-muted-foreground">적산온도</dt>
                    <dd className="text-right text-foreground">{fmt(b.prev.gdd, '℃·일')}</dd>
                  </>
                ) : null}
                {on.rainCum ? (
                  <>
                    <dt className="text-muted-foreground">누적 강수량</dt>
                    <dd className="text-right text-foreground">{fmt(b.prev.rainCum, 'mm')}</dd>
                  </>
                ) : null}
              </>
            ) : null}
          </dl>
        </div>
      ) : null}
    </div>
  )
}
