import { WEATHER_LAYERS, binLabels, colorAt, cssColor, type ColorScale, type WeatherLayerKey } from '@/lib/env-map'

/** 지도 왼쪽 아래 범례 — 기상은 색 띠, 토양은 구간 칸. */
export default function MapLegend({ mode, layer, soilScale, soilEdges, soilLabel }: {
  mode: 'weather' | 'soil'
  layer: WeatherLayerKey
  soilScale?: ColorScale
  soilEdges?: number[]
  soilLabel: string
}) {
  if (mode === 'weather') {
    const { scale, label, unit } = WEATHER_LAYERS[layer]
    const stops = scale.stops
    const gradient = scale.stepped
      ? stops.map(([, c], i) => `${c} ${(i / stops.length) * 100}% ${((i + 1) / stops.length) * 100}%`).join(', ')
      : stops.map(([, c], i) => `${c} ${(i / (stops.length - 1)) * 100}%`).join(', ')
    return (
      <div className="pointer-events-none absolute bottom-3 left-3 z-[1] w-[min(280px,calc(100%-24px))] rounded-lg border border-border bg-background px-3 py-2 shadow-sm" data-ui="map-legend">
        <p className="text-label text-foreground">{label} <span className="text-muted-foreground">({unit})</span></p>
        <div className="mt-1.5 h-2.5 rounded-sm" style={{ background: `linear-gradient(to right, ${gradient})` }} />
        <div className="mt-1 flex justify-between text-[0.875rem] tabular-nums text-muted-foreground">
          {(scale.stepped ? stops : stops.filter((_, i) => i % 2 === 0 || i === stops.length - 1)).map(([v]) => <span key={v}>{v}</span>)}
        </div>
      </div>
    )
  }
  if (!soilScale || !soilEdges) return null
  const labels = binLabels(soilEdges)
  // 구간 가운데 값의 색 — 패널 막대와 같은 색
  const mids = [soilEdges[0] - (soilEdges[1] - soilEdges[0]) / 2, ...soilEdges.slice(1).map((e, i) => (soilEdges[i] + e) / 2), soilEdges[soilEdges.length - 1] + (soilEdges[soilEdges.length - 1] - soilEdges[soilEdges.length - 2]) / 2]
  return (
    <div className="pointer-events-none absolute bottom-3 left-3 z-[1] w-[min(300px,calc(100%-24px))] rounded-lg border border-border bg-background px-3 py-2 shadow-sm" data-ui="map-legend">
      <p className="text-label text-foreground">{soilLabel}</p>
      <div className="mt-1.5 grid grid-cols-6 gap-0.5">
        {mids.map((m, i) => <span key={i} className="h-2.5 rounded-[2px]" style={{ background: cssColor(colorAt(soilScale, m)) }} />)}
      </div>
      <div className="mt-1 grid grid-cols-6 gap-0.5 text-center text-[0.875rem] leading-tight tabular-nums text-muted-foreground">
        {labels.map((l) => <span key={l}>{l.replace(' 이하', '↓').replace(' 초과', '↑')}</span>)}
      </div>
      <p className="mt-1 text-[0.875rem] text-muted-foreground">회색: 자료 없음</p>
    </div>
  )
}
