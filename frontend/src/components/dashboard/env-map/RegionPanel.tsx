import type { EnvWeatherSnapshot, ParcelProps, SoilChemStats, SoilMetricKey, SoilUseKey } from '@/api/dashboard/env-map'
import { PARCEL_FIELD, SOIL_METRIC_ORDER, binLabels, binMidpoints, colorAt, cssColor, estimateMean, parcelScaleUse, soilScale, timeLabel } from '@/lib/env-map'
import { Card, EmptyState } from '../../system'

type Selected = { sgg: string; name: string; parcel?: ParcelProps } | null

function nearestPoint(weather: EnvWeatherSnapshot, sgg: string) {
  return weather.points.find((p) => p.codes.includes(sgg)) ?? null
}

/** 48시간 기온 선 + 강수 막대 — 지금 보는 시각에 세로선. 누르면 그 시각으로. */
function PointChart({ weather, sgg, t, onPickTime }: { weather: EnvWeatherSnapshot; sgg: string; t: number; onPickTime: (i: number) => void }) {
  const point = nearestPoint(weather, sgg)
  if (!point) return <p className="text-label text-muted-foreground">이 시군구의 예보 지점을 찾지 못했습니다.</p>
  const n = weather.times.length
  const W = 300
  const H = 120
  const padL = 26
  const padR = 6
  const top = 8
  const bottom = 96
  const temps = point.tmp.filter((v): v is number => v != null)
  const lo = Math.floor(Math.min(...temps) - 1)
  const hi = Math.ceil(Math.max(...temps) + 1)
  const x = (i: number) => padL + (i / Math.max(n - 1, 1)) * (W - padL - padR)
  const y = (v: number) => bottom - ((v - lo) / Math.max(hi - lo, 1)) * (bottom - top)
  const path = point.tmp.map((v, i) => (v == null ? '' : `${i === 0 || point.tmp[i - 1] == null ? 'M' : 'L'}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join('')
  const maxRain = Math.max(5, ...point.pcp.map((v) => v ?? 0))
  const barW = Math.max(1.5, (W - padL - padR) / n - 1)
  const days = weather.times.flatMap((time, i) => (time.endsWith('T00:00') ? [i] : []))
  const tx = x(Math.min(t, n - 1))
  const temp = point.tmp[Math.round(t)]
  const rain = point.pcp[Math.round(t)]
  return (
    <div>
      <p className="text-label text-muted-foreground">
        {timeLabel(weather.times[Math.round(t)])} · 기온 <b className="tabular-nums text-foreground">{temp ?? '-'}°</b> · 강수 <b className="tabular-nums text-foreground">{rain ? `${rain}mm` : '없음'}</b>
      </p>
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="mt-2 w-full cursor-pointer select-none"
        role="img"
        aria-label={`${point.name} 기온·강수 예보 그래프`}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect()
          const px = ((e.clientX - rect.left) / rect.width) * W
          onPickTime(Math.max(0, Math.min(n - 1, Math.round(((px - padL) / (W - padL - padR)) * (n - 1)))))
        }}
      >
        {days.map((i) => <line key={i} x1={x(i)} x2={x(i)} y1={top} y2={bottom} stroke="#d9dfea" />)}
        {point.pcp.map((v, i) => (v && v > 0 ? <rect key={i} x={x(i) - barW / 2} y={bottom - (v / maxRain) * 40} width={barW} height={(v / maxRain) * 40} fill="#7fb8f9" /> : null))}
        <path d={path} fill="none" stroke="#c2410c" strokeWidth={1.8} />
        <line x1={tx} x2={tx} y1={top - 4} y2={bottom} stroke="#111a2e" strokeWidth={1} />
        <text x={2} y={top + 6} fontSize={12} fill="#55607a">{hi}°</text>
        <text x={2} y={bottom} fontSize={12} fill="#55607a">{lo}°</text>
        {days.filter((i) => x(i) < W - 58).map((i) => <text key={i} x={x(i) + 2} y={H - 8} fontSize={12} fill="#55607a">{timeLabel(weather.times[i]).split(' ')[0]}</text>)}
      </svg>
      <p className="mt-1 text-label text-muted-foreground">선: 기온 · 막대: 1시간 강수 · 그래프를 누르면 그 시각으로 지도가 바뀝니다.</p>
    </div>
  )
}

function SoilBars({ soil, sgg, metric, use }: { soil: SoilChemStats; sgg: string; metric: SoilMetricKey; use: SoilUseKey }) {
  const region = soil.regions[sgg]
  const edges = soil.meta.metrics[metric].edges[use]
  const areas = region?.[metric]?.[use]
  if (!edges || !areas) return <p className="text-label text-muted-foreground">이 시군구는 {soil.meta.uses[use]} {soil.meta.metrics[metric].label} 통계가 없습니다.</p>
  const total = areas.reduce((a, b) => a + b, 0)
  const scale = soilScale(metric, edges)
  const mids = binMidpoints(edges)
  const labels = binLabels(edges)
  const est = estimateMean(areas, edges)
  const unit = soil.meta.metrics[metric].unit
  return (
    <div>
      <p className="text-label text-muted-foreground">
        {soil.meta.uses[use]} {total.toLocaleString('ko-KR')}ha · 추정 평균 <b className="tabular-nums text-foreground">{est ? est.mean.toFixed(metric === 'ph' ? 1 : 0) : '-'}</b>{unit ? ` ${unit}` : ''}
      </p>
      <ul className="mt-2 space-y-1">
        {areas.map((a, i) => (
          <li key={i} className="grid grid-cols-[72px_1fr_48px] items-center gap-2 text-label">
            <span className="tabular-nums text-muted-foreground">{labels[i]}</span>
            <span className="h-3 rounded-sm bg-muted">
              <span className="block h-full rounded-sm" style={{ width: `${total ? (a / total) * 100 : 0}%`, background: cssColor(colorAt(scale, mids[i])) }} />
            </span>
            <span className="text-right tabular-nums text-foreground">{total ? Math.round((a / total) * 100) : 0}%</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function SoilSummary({ soil, sgg, use }: { soil: SoilChemStats; sgg: string; use: SoilUseKey }) {
  const region = soil.regions[sgg]
  if (!region) return null
  const rows = SOIL_METRIC_ORDER.flatMap((key) => {
    const meta = soil.meta.metrics[key]
    const u = meta.edges[use] ? use : 'paddy'
    const est = estimateMean(region[key]?.[u], meta.edges[u])
    return est ? [{ key, label: meta.label, unit: meta.unit, value: est.mean.toFixed(key === 'ph' ? 1 : key === 'om' || key === 'ap' || key === 'si' ? 0 : 2), use: u }] : []
  })
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-border pt-3">
      {rows.map((row) => (
        <div key={row.key} className="flex items-baseline justify-between gap-2">
          <dt className="text-label text-muted-foreground">{row.label}{row.use !== use ? `(${soil.meta.uses[row.use]})` : ''}</dt>
          <dd className="text-label tabular-nums text-foreground">{row.value}{row.unit ? <span className="ml-0.5 text-muted-foreground">{row.unit}</span> : null}</dd>
        </div>
      ))}
    </dl>
  )
}

function examDate(day: string) {
  return day.length === 8 ? `${day.slice(0, 4)}.${Number(day.slice(4, 6))}.${Number(day.slice(6, 8))}` : day
}

/** 누른 필지의 최근 토양검정값 — 고른 성분은 굵게, 값 옆 점은 지도와 같은 색. */
function ParcelExam({ parcel, soil, metric }: { parcel: ParcelProps; soil: SoilChemStats; metric: SoilMetricKey }) {
  const rows = SOIL_METRIC_ORDER.map((key) => {
    const meta = soil.meta.metrics[key]
    const value = parcel[PARCEL_FIELD[key]]
    const edges = meta.edges[parcelScaleUse(key)]
    const color = value != null && edges ? cssColor(colorAt(soilScale(key, edges), value)) : undefined
    return { key, label: meta.label, unit: meta.unit, value, color }
  })
  return (
    <div>
      <p className="text-label text-muted-foreground">
        {parcel.lot} · 팜맵 {parcel.land} · 검정 {examDate(parcel.exam_day)}({parcel.exam_type})
      </p>
      <dl className="mt-2 divide-y divide-border">
        {rows.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-2 py-1.5">
            <dt className={row.key === metric ? 'text-label font-semibold text-foreground' : 'text-label text-muted-foreground'}>{row.label}</dt>
            <dd className="flex items-center gap-2 text-label tabular-nums text-foreground">
              {row.color ? <span aria-hidden="true" className="size-2.5 rounded-full" style={{ background: row.color }} /> : null}
              {row.value ?? '–'}{row.value != null && row.unit ? <span className="text-muted-foreground">{row.unit}</span> : null}
            </dd>
          </div>
        ))}
        {parcel.elcd != null ? (
          <div className="flex items-center justify-between gap-2 py-1.5">
            <dt className="text-label text-muted-foreground">전기전도도(EC)</dt>
            <dd className="text-label tabular-nums text-foreground">{parcel.elcd}<span className="ml-1 text-muted-foreground">dS/m</span></dd>
          </div>
        ) : null}
      </dl>
    </div>
  )
}

/** 오른쪽(휴대폰은 아래) — 누른 시군구의 예보·토양. */
export default function RegionPanel({ selected, mode, weather, t, onPickTime, soil, metric, use }: {
  selected: Selected
  mode: 'weather' | 'soil'
  weather: EnvWeatherSnapshot | null
  t: number
  onPickTime: (i: number) => void
  soil: SoilChemStats | null
  metric: SoilMetricKey
  use: SoilUseKey
}) {
  if (!selected) {
    return (
      <aside aria-label="지역 정보" className="self-start">
        <EmptyState title="지도에서 시군구를 누르세요">그 지역의 시간별 기온·강수와 농경지 토양 성분 분포가 여기에 나옵니다.</EmptyState>
      </aside>
    )
  }
  const [sido, ...rest] = selected.name.split(' ')
  const soilName = rest.join(' ')
  const weatherBlock = weather ? {
    label: '기상 예보',
    body: (
      <>
        <h3 className="mb-1 text-label font-semibold text-foreground">기상 예보</h3>
        <PointChart weather={weather} sgg={selected.sgg} t={t} onPickTime={onPickTime} />
      </>
    ),
  } : null
  const parcelBlock = soil && selected.parcel ? {
    label: '필지 토양검정',
    body: (
      <>
        <h3 className="mb-1 text-label font-semibold text-foreground">이 필지의 토양검정</h3>
        <ParcelExam parcel={selected.parcel} soil={soil} metric={metric} />
      </>
    ),
  } : null
  const soilBlock = soil ? {
    label: '토양 화학성',
    body: (
      <>
        <h3 className="mb-1 text-label font-semibold text-foreground">{selected.parcel ? `${soilName} 전체 ` : '농경지 '}{soil.meta.metrics[metric].label} 분포</h3>
        <SoilBars soil={soil} sgg={selected.sgg} metric={metric} use={use} />
        <SoilSummary soil={soil} sgg={selected.sgg} use={use} />
      </>
    ),
  } : null
  return (
    <Card aria-label={`${selected.name} 정보`} className="self-start">
      <p className="text-label text-muted-foreground">{sido}</p>
      <h2 className="mt-0.5 text-heading text-foreground">{soilName || sido}</h2>

      {/* 지금 보는 지도의 내용만 — 기상 지도에서는 예보, 토양 지도에서는 토양. */}
      {(mode === 'weather' ? [weatherBlock] : [parcelBlock, soilBlock]).filter(Boolean).map((block, i) => (
        block ? <section key={block.label} className={i === 0 ? 'mt-4' : 'mt-5 border-t border-border pt-4'} aria-label={block.label}>{block.body}</section> : null
      ))}
    </Card>
  )
}
