import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AttributionControl,
  Map as MapLibreMap,
  Marker,
  NavigationControl,
  type ExpressionSpecification,
  type GeoJSONSource,
  type ImageSource,
  type ImageSourceSpecification,
  type MapMouseEvent,
  type StyleSpecification,
  setWorkerUrl,
} from 'maplibre-gl'
// 묶은 뒤에는 MapLibre가 작업자 파일을 스스로 못 찾는다 → Vite가 따로 묶은 작업자 주소를 알려 준다.
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import type { Feature as GeoFeature, FeatureCollection, MultiPolygon, Polygon } from 'geojson'
import 'maplibre-gl/dist/maplibre-gl.css'
import { Pause, Play, RotateCcw } from 'lucide-react'
import {
  fetchEnvWeather,
  fetchParcels,
  fetchSoilChemStats,
  type EnvWeatherSnapshot,
  type ParcelProps,
  type SoilChemStats,
  type SoilMetricKey,
  type SoilUseKey,
} from '@/api/dashboard/env-map'
import {
  KOREA_GRID,
  SOIL_METRIC_ORDER,
  SOIL_USE_ORDER,
  PARCEL_FIELD,
  WEATHER_LAYERS,
  buildIdwWeights,
  kmBetween,
  parcelColorExpression,
  parcelScaleUse,
  colorAt,
  cssColor,
  gridCorners,
  interpolateFrame,
  lonLatToPixel,
  mercY,
  nowIndex,
  paintFrame,
  pointValuesAt,
  soilRegionValues,
  soilScale,
  timeLabel,
  layoutTimeTicks,
  type IdwWeights,
  type WeatherLayerKey,
} from '@/lib/env-map'
import { PageFrame, PageToolbar, SegmentedControl, SourceNote, ErrorState } from '../system'
import { useElementWidth } from '../farm/use-farms'
import { cn } from '@/lib/utils'
import RegionPanel from './env-map/RegionPanel'
import MapLegend from './env-map/MapLegend'

type Mode = 'weather' | 'soil'
type Selected = { sgg: string; name: string; parcel?: ParcelProps } | null
type Feature = GeoFeature<Polygon | MultiPolygon, { sgg: string; name: string }>

const SIDO_LABELS: [string, number, number][] = [
  ['서울', 127.006, 37.554], ['부산', 129.063, 35.198], ['대구', 128.623, 35.88], ['인천', 126.688, 37.446],
  ['전남광주', 126.9, 34.984], ['대전', 127.404, 36.36], ['울산', 129.234, 35.544], ['세종', 127.273, 36.51],
  ['경기', 127.414, 37.341], ['강원', 128.298, 37.739], ['충북', 127.707, 36.853], ['충남', 126.845, 36.527],
  ['경북', 128.907, 36.631], ['경남', 128.19, 35.349], ['제주', 126.554, 33.382], ['전북', 127.261, 35.711],
]

setWorkerUrl(maplibreWorkerUrl)

const SOIL_LABEL: Record<SoilMetricKey, string> = { ph: 'pH', om: '유기물', ap: '유효인산', k: '칼륨', ca: '칼슘', mg: '마그네슘', si: '유효규산' }

const MINOR_SIDO = new Set(['인천', '세종', '대전', '울산'])

const BASE_STYLE: StyleSpecification = {
  version: 8,
  // 한글은 localIdeographFontFamily(기기 글꼴)로 그리고, 숫자·영문만 이 글꼴 파일을 받는다.
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {},
  layers: [{ id: 'sea', type: 'background', paint: { 'background-color': '#eef1f4' } }],
}

const PLAY_HOURS_PER_SECOND = 3
/** 이 배율부터 필지(팜맵 경계 + 토양검정)를 그린다. */
const PARCEL_ZOOM = 13
const MAX_PARCEL_FEATURES = 6000
// 확대했을 때만 깔리는 배경(길·물·건물·마을 이름) — OpenFreeMap(OpenStreetMap, 키 없음).
const DETAIL_TILES = 'https://tiles.openfreemap.org/planet'
const DETAIL_MINZOOM = 10
const PLACE_NAME = ['coalesce', ['get', 'name:ko'], ['get', 'name']]
const MODE_OPTIONS: { value: Mode; label: string }[] = [{ value: 'weather', label: '기상' }, { value: 'soil', label: '토양 화학성' }]
const WEATHER_OPTIONS = (Object.keys(WEATHER_LAYERS) as WeatherLayerKey[]).map((key) => ({ value: key, label: WEATHER_LAYERS[key].label }))

function landMask(features: Feature[]) {
  const { width, height, west, east, north, south } = KOREA_GRID
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  const mask = new Uint8Array(width * height)
  if (!ctx) return mask
  const top = mercY(north)
  const span = top - mercY(south)
  ctx.fillStyle = '#000'
  ctx.strokeStyle = '#000'
  ctx.lineWidth = 1.2 // 작은 섬도 한 칸은 칠해지게
  ctx.beginPath()
  for (const feature of features) {
    const polys = feature.geometry.type === 'Polygon' ? [feature.geometry.coordinates] : feature.geometry.coordinates
    for (const rings of polys) {
      for (const ring of rings) {
        ring.forEach(([lon, lat], i) => {
          const x = ((lon - west) / (east - west)) * width
          const y = ((top - mercY(lat)) / span) * height
          if (i === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        })
        ctx.closePath()
      }
    }
  }
  ctx.fill('evenodd')
  ctx.stroke()
  const data = ctx.getImageData(0, 0, width, height).data
  for (let i = 0; i < mask.length; i += 1) mask[i] = data[i * 4 + 3] > 40 ? 1 : 0
  return mask
}

export default function EnvMapPage() {
  const containerRef = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MapLibreMap | null>(null)
  const tooltipRef = useRef<HTMLDivElement>(null)
  const [mapReady, setMapReady] = useState(false)
  const [features, setFeatures] = useState<Feature[] | null>(null)
  const [weather, setWeather] = useState<EnvWeatherSnapshot | null>(null)
  const [weatherState, setWeatherState] = useState<'loading' | 'preparing' | 'ok' | 'error'>('loading')
  const [soil, setSoil] = useState<SoilChemStats | null>(null)
  const [mode, setMode] = useState<Mode>('weather')
  const [layer, setLayer] = useState<WeatherLayerKey>('tmp')
  const [metric, setMetric] = useState<SoilMetricKey>('ph')
  const [use, setUse] = useState<SoilUseKey>('upland')
  const [t, setT] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [selected, setSelected] = useState<Selected>(null)
  const frameRef = useRef<Float32Array | null>(null)
  const [zoom, setZoom] = useState(0)
  const [parcelState, setParcelState] = useState<{ status: 'idle' | 'loading' | 'ok' | 'error'; shown: number; nearby?: number }>({ status: 'idle', shown: 0 })
  const parcelCenters = useRef<[number, number][]>([])
  const parcelFeatures = useRef(new Map<string, GeoFeature<MultiPolygon, ParcelProps>>())

  useEffect(() => {
    const previousTitle = document.title
    document.title = '농업 환경 지도 · ORFA'
    return () => { document.title = previousTitle }
  }, [])

  // ── 자료
  useEffect(() => {
    let cancelled = false
    void fetch('/geo/sigungu.geojson').then((r) => r.json()).then((geo: FeatureCollection) => {
      if (!cancelled) setFeatures(geo.features as Feature[])
    }).catch(() => { if (!cancelled) setFeatures([]) })
    // 토양 화학성은 '토양' 보기로 바꿀 때만 쓴다 — 시군 경계·기상 자료·지도 조각과 다투지 않게 낮은 우선순위로(지원 안 하면 무시된다)
    void fetchSoilChemStats({ priority: 'low' }).then((data) => { if (!cancelled) setSoil(data) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    let timer: number | undefined
    const load = async () => {
      const data = await fetchEnvWeather()
      if (cancelled) return
      if (data.status === 'ok') {
        setWeather(data)
        setWeatherState('ok')
        setT((prev) => (prev === 0 ? nowIndex(data.times) : Math.min(prev, data.times.length - 1)))
      } else if (data.status === 'preparing') {
        setWeatherState('preparing')
        timer = window.setTimeout(load, data.retry_after * 1000)
      } else {
        setWeatherState('error')
      }
    }
    void load()
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [])

  // ── 지도 만들기
  useEffect(() => {
    if (!containerRef.current) return
    const map = new MapLibreMap({
      container: containerRef.current,
      style: BASE_STYLE,
      bounds: [[124.6, 33.0], [131.0, 38.65]],
      fitBoundsOptions: { padding: 16 },
      minZoom: 5,
      maxZoom: 17,
      // 주소 뒤 #map=배율/위도/경도 — 보던 자리를 링크로 나누고, 새로 고쳐도 그 자리에서 연다.
      hash: 'map',
      maxBounds: [[121.5, 31.5], [134.0, 40.0]],
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      attributionControl: false,
      localIdeographFontFamily: "'Pretendard Variable', 'Noto Sans KR', sans-serif",
    })
    map.touchZoomRotate.disableRotation()
    map.addControl(new NavigationControl({ showCompass: false }), 'top-right')
    // 범례가 왼쪽 아래를 쓰므로 출처는 왼쪽 위(접힌 ⓘ).
    map.addControl(new AttributionControl({ compact: true, customAttribution: '행정 경계: 통계청 SGIS(vuski/admdongkor, CC BY 4.0)' }), 'top-left')
    // 멀리서 보면 작은 시도 이름이 겹친다 → 확대 전에는 숨긴다.
    const syncFar = () => {
      containerRef.current?.classList.toggle('orfa-envmap--far', map.getZoom() < 6.4)
      setZoom(Math.round(map.getZoom() * 10) / 10)
    }
    map.on('zoom', syncFar)
    mapRef.current = map
    map.on('load', () => {
      for (const [name, lon, lat] of SIDO_LABELS) {
        const el = document.createElement('span')
        el.className = 'orfa-envmap-sido-label'
        if (MINOR_SIDO.has(name)) el.dataset.minor = ''
        el.textContent = name
        new Marker({ element: el }).setLngLat([lon, lat]).addTo(map)
      }
      syncFar()
      // 출처는 ⓘ로 접어 두고 누르면 펼친다(처음부터 펼쳐지면 휴대폰에서 지도를 가린다).
      containerRef.current?.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show')
      setMapReady(true)
    })
    return () => {
      map.remove()
      mapRef.current = null
      setMapReady(false)
    }
  }, [])

  // ── 경계·토양·래스터 레이어
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !features) return
    if (map.getSource('sigungu')) return
    map.addSource('sigungu', { type: 'geojson', data: { type: 'FeatureCollection', features }, promoteId: 'sgg' })
    map.addSource('sido', { type: 'geojson', data: new URL('/geo/sido.geojson', window.location.origin).href })
    map.addSource('weather-img', { type: 'image', coordinates: gridCorners(KOREA_GRID) } as ImageSourceSpecification)
    map.addLayer({ id: 'land', type: 'fill', source: 'sigungu', paint: { 'fill-color': '#fafafa' } })
    // 확대 배경 — 땅 위에 물·숲·길·건물. 시군구 단색 면은 확대할수록 옅어진다.
    map.addSource('detail', { type: 'vector', url: DETAIL_TILES, attribution: '© OpenStreetMap · OpenFreeMap' })
    const z = { minzoom: DETAIL_MINZOOM }
    map.addLayer({ id: 'd-wood', type: 'fill', source: 'detail', 'source-layer': 'landcover', ...z, filter: ['==', ['get', 'class'], 'wood'], paint: { 'fill-color': '#e7efe2' } })
    map.addLayer({ id: 'd-residential', type: 'fill', source: 'detail', 'source-layer': 'landuse', ...z, filter: ['==', ['get', 'class'], 'residential'], paint: { 'fill-color': '#f0eeeb' } })
    map.addLayer({ id: 'd-water', type: 'fill', source: 'detail', 'source-layer': 'water', ...z, paint: { 'fill-color': '#cfe1ee' } })
    map.addLayer({ id: 'd-waterway', type: 'line', source: 'detail', 'source-layer': 'waterway', ...z, paint: { 'line-color': '#b7d3e6', 'line-width': 1 } })
    map.addLayer({ id: 'd-building', type: 'fill', source: 'detail', 'source-layer': 'building', minzoom: 14, paint: { 'fill-color': '#e3e0dc', 'fill-outline-color': '#d4d0cb' } })
    map.addLayer({ id: 'd-road-minor', type: 'line', source: 'detail', 'source-layer': 'transportation', minzoom: 12, filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track']]], paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.6, 16, 3] } })
    map.addLayer({ id: 'd-road-major', type: 'line', source: 'detail', 'source-layer': 'transportation', ...z, filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']]], paint: { 'line-color': '#ffffff', 'line-width': ['interpolate', ['linear'], ['zoom'], 10, 1, 16, 6] } })
    map.addLayer({ id: 'soil-fill', type: 'fill', source: 'sigungu', layout: { visibility: 'none' }, paint: { 'fill-color': '#e5e5e5', 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 10, 0.92, 12, 0] } })
    map.setPaintProperty('land', 'fill-opacity', ['interpolate', ['linear'], ['zoom'], 9.5, 1, 11, 0])
    map.addSource('parcels', { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id' })
    map.addLayer({ id: 'parcel-fill', type: 'fill', source: 'parcels', minzoom: PARCEL_ZOOM - 0.5, layout: { visibility: 'none' }, paint: { 'fill-color': '#d4d4d4', 'fill-opacity': 0.9 } })
    map.addLayer({ id: 'parcel-line', type: 'line', source: 'parcels', minzoom: PARCEL_ZOOM - 0.5, layout: { visibility: 'none' }, paint: { 'line-color': '#404040', 'line-width': ['interpolate', ['linear'], ['zoom'], 13, 0.4, 17, 1.2] } })
    map.addLayer({ id: 'parcel-selected', type: 'line', source: 'parcels', filter: ['==', ['get', 'id'], ''], paint: { 'line-color': '#0a0a0a', 'line-width': 3 } })
    map.addLayer({ id: 'weather', type: 'raster', source: 'weather-img', paint: { 'raster-opacity': 0.88, 'raster-resampling': 'linear', 'raster-fade-duration': 0 } })
    map.addLayer({ id: 'sigungu-line', type: 'line', source: 'sigungu', paint: { 'line-color': '#ffffff', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 5.5, 0.55, 8, 0.95], 'line-width': ['interpolate', ['linear'], ['zoom'], 5.5, 0.5, 9, 1] } })
    map.addLayer({ id: 'sido-line', type: 'line', source: 'sido', paint: { 'line-color': '#525252', 'line-width': ['interpolate', ['linear'], ['zoom'], 5, 0.6, 9, 1.4] } })
    map.addLayer({ id: 'hover-line', type: 'line', source: 'sigungu', filter: ['==', ['get', 'sgg'], ''], paint: { 'line-color': '#404040', 'line-width': 1.2 } })
    map.addLayer({ id: 'selected-line', type: 'line', source: 'sigungu', filter: ['==', ['get', 'sgg'], ''], paint: { 'line-color': '#0a0a0a', 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 2.4, 12, 1] } })
    map.addLayer({
      id: 'd-place', type: 'symbol', source: 'detail', 'source-layer': 'place', minzoom: 11,
      filter: ['in', ['get', 'class'], ['literal', ['town', 'village', 'hamlet', 'suburb', 'neighbourhood']]],
      layout: { 'text-field': PLACE_NAME as unknown as ExpressionSpecification, 'text-font': ['Noto Sans Regular'], 'text-size': 12 },
      paint: { 'text-color': '#404040', 'text-halo-color': '#ffffff', 'text-halo-width': 1.4 },
    })
  }, [mapReady, features])

  // ── 기상 보간 무게(지점·바다 칸이 정해지면 한 번)
  const idw = useMemo<IdwWeights | null>(() => {
    if (!weather || !features?.length) return null
    return buildIdwWeights(KOREA_GRID, weather.points, landMask(features))
  }, [weather, features])

  const series = useMemo(() => (weather ? weather.points.map((p) => p[layer]) : []), [weather, layer])
  const scratch = useMemo(() => ({
    values: new Float32Array(weather?.points.length ?? 0),
    frame: new Float32Array(KOREA_GRID.width * KOREA_GRID.height),
    image: new Uint8ClampedArray(KOREA_GRID.width * KOREA_GRID.height * 4),
  }), [weather])

  // ── 기상 한 장 그리기
  useEffect(() => {
    const map = mapRef.current
    if (!map || !idw || !map.getSource('weather-img')) return
    pointValuesAt(series, t, scratch.values)
    interpolateFrame(idw, scratch.values, scratch.frame)
    paintFrame(scratch.frame, WEATHER_LAYERS[layer].scale, scratch.image)
    frameRef.current = scratch.frame
    const imageData = new ImageData(new Uint8ClampedArray(scratch.image), KOREA_GRID.width, KOREA_GRID.height)
    ;(map.getSource('weather-img') as ImageSource).updateImage({ image: imageData })
  }, [idw, series, t, layer, scratch, mapReady, features])

  // ── 토양 색
  const soilView = useMemo(() => (soil ? soilRegionValues(soil, metric, use) : null), [soil, metric, use])
  const soilColors = useMemo(() => {
    if (!soilView?.edges) return null
    const scale = soilScale(metric, soilView.edges)
    return { scale, byCode: Object.fromEntries(Object.entries(soilView.values).map(([code, v]) => [code, cssColor(colorAt(scale, v.mean))])) }
  }, [soilView, metric])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer('soil-fill')) return
    const entries = Object.entries(soilColors?.byCode ?? {})
    const color: ExpressionSpecification | string = entries.length
      ? (['match', ['get', 'sgg'], ...entries.flat(), '#e5e5e5'] as unknown as ExpressionSpecification)
      : '#e5e5e5'
    map.setPaintProperty('soil-fill', 'fill-color', color)
    map.setLayoutProperty('soil-fill', 'visibility', mode === 'soil' ? 'visible' : 'none')
    map.setLayoutProperty('weather', 'visibility', mode === 'weather' ? 'visible' : 'none')
  }, [soilColors, mode, mapReady, features])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer('selected-line')) return
    map.setFilter('selected-line', ['==', ['get', 'sgg'], selected?.sgg ?? ''])
  }, [selected, mapReady, features])

  // ── 필지: 토양 화학성 지도를 13배율 이상 확대하면 화면 가운데 반경 1km 필지를 받아 쌓는다
  const parcelMode = mode === 'soil' && zoom >= PARCEL_ZOOM
  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !features || !parcelMode) return
    const controller = new AbortController()
    let timer: number | undefined
    const load = () => {
      const { lng, lat } = map.getCenter()
      const center: [number, number] = [lng, lat]
      if (parcelCenters.current.some((c) => kmBetween(c, center) < 0.6)) return
      setParcelState((s) => ({ ...s, status: 'loading' }))
      void fetchParcels(lng, lat, controller.signal).then((data) => {
        if (controller.signal.aborted) return
        if (data.status === 'error') {
          setParcelState((s) => ({ ...s, status: 'error' }))
          return
        }
        parcelCenters.current.push(center)
        const store = parcelFeatures.current
        for (const feature of data.features) store.set(feature.properties.id, feature)
        // 너무 많이 쌓이면 오래된 것부터 버린다(Map은 넣은 순서를 기억한다).
        while (store.size > MAX_PARCEL_FEATURES) store.delete(store.keys().next().value as string)
        ;(map.getSource('parcels') as GeoJSONSource | undefined)?.setData({ type: 'FeatureCollection', features: [...store.values()] })
        setParcelState({ status: 'ok', shown: store.size, nearby: data.parcel_count })
      })
    }
    const onMoveEnd = () => {
      window.clearTimeout(timer)
      timer = window.setTimeout(load, 350)
    }
    load()
    map.on('moveend', onMoveEnd)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
      map.off('moveend', onMoveEnd)
    }
  }, [parcelMode, mapReady, features])

  // 필지 색 = 고른 성분(밭 기준 구간 색, 유효규산은 논)
  const parcelScale = useMemo(() => {
    const edges = soil?.meta.metrics[metric].edges[parcelScaleUse(metric)]
    return edges ? soilScale(metric, edges) : null
  }, [soil, metric])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer('parcel-fill')) return
    const visible = mode === 'soil' ? 'visible' : 'none'
    map.setLayoutProperty('parcel-fill', 'visibility', visible)
    map.setLayoutProperty('parcel-line', 'visibility', visible)
    if (parcelScale) map.setPaintProperty('parcel-fill', 'fill-color', parcelColorExpression(metric, parcelScale) as unknown as ExpressionSpecification)
  }, [mode, metric, parcelScale, mapReady, features])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !map.getLayer('parcel-selected')) return
    map.setFilter('parcel-selected', ['==', ['get', 'id'], selected?.parcel?.id ?? ''])
  }, [selected, mapReady, features])

  // ── 마우스 값 읽기·누르기
  const readout = useRef({ mode, layer, metric, soilView })
  useEffect(() => {
    readout.current = { mode, layer, metric, soilView }
  }, [mode, layer, metric, soilView])

  useEffect(() => {
    const map = mapRef.current
    if (!map || !mapReady || !features) return
    const tooltip = tooltipRef.current
    const onMove = (e: MapMouseEvent) => {
      const parcel = map.getLayer('parcel-fill') && map.getLayoutProperty('parcel-fill', 'visibility') === 'visible'
        ? map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] })[0]
        : undefined
      if (parcel && tooltip && (e.originalEvent as PointerEvent).pointerType !== 'touch') {
        const { metric: k } = readout.current
        const v = parcel.properties?.[PARCEL_FIELD[k]]
        map.getCanvas().style.cursor = 'pointer'
        map.setFilter('hover-line', ['==', ['get', 'sgg'], ''])
        tooltip.textContent = `${parcel.properties?.lot ?? ''} · ${SOIL_LABEL[k]} ${typeof v === 'number' ? v : '없음'}`
        tooltip.style.transform = `translate(${e.point.x + 12}px, ${e.point.y + 12}px)`
        tooltip.hidden = false
        return
      }
      const feature = map.queryRenderedFeatures(e.point, { layers: ['land'] })[0]
      map.setFilter('hover-line', ['==', ['get', 'sgg'], feature?.properties?.sgg ?? ''])
      map.getCanvas().style.cursor = feature ? 'pointer' : ''
      if (!tooltip) return
      if (!feature || (e.originalEvent as PointerEvent).pointerType === 'touch') {
        tooltip.hidden = true
        return
      }
      const { mode: m, layer: l, metric: k, soilView: sv } = readout.current
      let value = '자료 없음'
      if (m === 'weather') {
        const cell = lonLatToPixel(KOREA_GRID, e.lngLat.lng, e.lngLat.lat)
        const v = cell >= 0 ? frameRef.current?.[cell] : undefined
        if (v != null && !Number.isNaN(v)) value = `${v.toFixed(WEATHER_LAYERS[l].digits)}${WEATHER_LAYERS[l].unit}`
      } else {
        const est = sv?.values[feature.properties?.sgg as string]
        if (est) value = `평균 약 ${est.mean.toFixed(k === 'ph' ? 1 : 0)}`
      }
      tooltip.textContent = `${(feature.properties?.name as string).replace(/^\S+\s/, '')} · ${value}`
      tooltip.style.transform = `translate(${e.point.x + 12}px, ${e.point.y + 12}px)`
      tooltip.hidden = false
    }
    const onLeave = () => {
      if (tooltip) tooltip.hidden = true
      map.setFilter('hover-line', ['==', ['get', 'sgg'], ''])
    }
    const onClick = (e: MapMouseEvent) => {
      const feature = map.queryRenderedFeatures(e.point, { layers: ['land'] })[0]
      if (!feature) return
      const parcel = map.getLayoutProperty('parcel-fill', 'visibility') === 'visible'
        ? map.queryRenderedFeatures(e.point, { layers: ['parcel-fill'] })[0]
        : undefined
      setSelected({
        sgg: feature.properties?.sgg as string,
        name: feature.properties?.name as string,
        parcel: parcel ? (parcel.properties as ParcelProps) : undefined,
      })
    }
    map.on('mousemove', onMove)
    map.on('mouseout', onLeave)
    map.on('click', onClick)
    return () => {
      map.off('mousemove', onMove)
      map.off('mouseout', onLeave)
      map.off('click', onClick)
    }
  }, [mapReady, features])

  // ── 재생
  const maxT = weather ? weather.times.length - 1 : 0
  useEffect(() => {
    if (!playing || !weather) return
    let raf = 0
    let last = performance.now()
    const step = (now: number) => {
      const dt = (now - last) / 1000
      last = now
      setT((prev) => {
        const next = prev + dt * PLAY_HOURS_PER_SECOND
        return next >= maxT ? 0 : next
      })
      raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [playing, weather, maxT])

  const togglePlay = useCallback(() => setPlaying((p) => !p), [])
  const tIndex = Math.round(t)
  const currentTime = weather?.times[Math.min(tIndex, maxT)]
  const extended = weather?.extended_from != null && tIndex >= weather.extended_from
  const [tickBoxRef, tickBoxWidth] = useElementWidth<HTMLDivElement>()
  const dayTicks = useMemo(() => (weather ? layoutTimeTicks(weather.times, tickBoxWidth) : []), [weather, tickBoxWidth])

  const soilMeta = soil?.meta.metrics[metric]
  const usesForMetric = soil ? SOIL_USE_ORDER.filter((u) => soil.meta.metrics[metric].edges[u]) : []

  return (
    <PageFrame title="농업 환경 지도" width="wide">
        <PageToolbar className="mb-3" start={(
          <>
          <SegmentedControl label="지도 종류" value={mode} options={MODE_OPTIONS} onChange={(v) => { setMode(v); setPlaying(false) }} />
          {mode === 'weather' ? (
            <SegmentedControl label="기상 요소" value={layer} options={WEATHER_OPTIONS} onChange={setLayer} />
          ) : soil ? (
            <>
              <label className="sr-only" htmlFor="envmap-metric">토양 성분</label>
              <select id="envmap-metric" className="orfa-control h-9 rounded-lg border border-border bg-background px-2.5 text-label" style={{ minHeight: 36 }} value={metric} onChange={(e) => {
                const next = e.target.value as SoilMetricKey
                setMetric(next)
                if (!soil.meta.metrics[next].edges[use]) setUse('paddy')
              }}>
                {SOIL_METRIC_ORDER.map((key) => <option key={key} value={key}>{soil.meta.metrics[key].label}</option>)}
              </select>
              {usesForMetric.length > 1 ? (
                <SegmentedControl label="토지 이용" value={use} options={usesForMetric.map((u) => ({ value: u, label: soil.meta.uses[u] }))} onChange={setUse} />
              ) : <span className="text-label text-muted-foreground">논만 조사</span>}
            </>
          ) : null}
          </>
        )} />

        {mode === 'soil' ? (
          <p className="mb-3 text-label text-muted-foreground" aria-live="polite">
            {zoom < PARCEL_ZOOM
              ? '시군구 평균 색입니다. 마을이 보일 만큼 확대하면 필지마다 검정값으로 칠합니다.'
              : parcelState.status === 'loading'
                ? '이 근처 필지를 불러오는 중…'
                : parcelState.status === 'error'
                  ? '필지를 불러오지 못했습니다. 지도를 조금 옮기면 다시 시도합니다.'
                  : `검정 필지 ${parcelState.shown.toLocaleString('ko-KR')}곳`}
          </p>
        ) : null}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
          <div className="min-w-0">
            <div className="relative overflow-hidden rounded-xl border border-border bg-[#eef1f4]">
              <div ref={containerRef} className="orfa-envmap h-[min(72vh,680px)] min-h-[420px] w-full max-md:h-[62vh] max-md:min-h-[360px]" aria-label="농업 환경 지도" role="region" />
              <div ref={tooltipRef} hidden className="pointer-events-none absolute left-0 top-0 z-10 rounded-md bg-foreground px-2 py-1 text-label text-background shadow-md" />
              <MapLegend
                mode={mode}
                layer={layer}
                soilScale={parcelMode ? parcelScale ?? undefined : soilColors?.scale}
                soilEdges={parcelMode ? soil?.meta.metrics[metric].edges[parcelScaleUse(metric)] : soilView?.edges}
                soilLabel={soilMeta ? (parcelMode
                  ? `${soilMeta.label}${soilMeta.unit ? ` (${soilMeta.unit})` : ''} · 필지 검정값`
                  : `${soilMeta.label}${soilMeta.unit ? ` (${soilMeta.unit})` : ''} · ${soil?.meta.uses[use]} 추정 평균`) : ''}
              />
              {mode === 'weather' && weatherState !== 'ok' ? (
                // 모으는 중 안내는 1초 넘게 걸릴 때만(보통 새로고침은 0.5초 안에 끝나 '처음 한 번 1분쯤'이 번쩍이기만 했다)
                <div className={`absolute inset-0 grid place-items-center bg-background/60 text-body text-subtle${weatherState === 'error' ? '' : ' orfa-late-fade'}`}>
                  {weatherState === 'error' ? '기상 자료를 불러오지 못했습니다.' : '전국 예보를 모으는 중입니다(처음 한 번 1분쯤).'}
                </div>
              ) : null}
            </div>

            {mode === 'weather' && weather ? (
              <div className="mt-3 rounded-xl border border-border bg-card p-3" data-ui="time-bar">
                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={togglePlay}
                    aria-label={playing ? '멈춤' : '재생'}
                    className="orfa-press grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground max-md:size-11"
                  >
                    {playing ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="text-subheading tabular-nums text-foreground" aria-live="polite">
                        {currentTime ? timeLabel(currentTime) : ''}
                        {extended ? <span className="ml-2 text-label font-normal text-muted-foreground">3시간 간격·강수·바람은 단계 예보</span> : null}
                      </p>
                      <button type="button" onClick={() => { setPlaying(false); setT(nowIndex(weather.times)) }} className="inline-flex items-center gap-1 rounded-md px-1.5 text-label text-muted-foreground hover:text-foreground max-md:min-h-11">
                        <RotateCcw className="size-3.5" aria-hidden="true" /> 지금
                      </button>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={maxT}
                      step={1}
                      value={tIndex}
                      onChange={(e) => { setPlaying(false); setT(Number(e.target.value)) }}
                      aria-label="예보 시각"
                      aria-valuetext={currentTime ? timeLabel(currentTime) : undefined}
                      className="orfa-envmap-range mt-2 w-full"
                    />
                    <div ref={tickBoxRef} className="relative mt-0.5 h-5 text-label text-muted-foreground" aria-hidden="true">
                      {dayTicks.map((tick) => (
                        <span key={tick.i} className={cn('absolute whitespace-nowrap', tick.align === 'center' ? '-translate-x-1/2' : tick.align === 'end' ? '-translate-x-full' : '')} style={{ left: `${(tick.i / Math.max(maxT, 1)) * 100}%` }}>{tick.label}</span>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            ) : null}
            {mode === 'soil' && !soil ? <ErrorState className="mt-3" title="토양 통계를 불러오지 못했습니다." /> : null}
          </div>

          <RegionPanel
            selected={selected}
            mode={mode}
            weather={weather}
            t={t}
            onPickTime={(i) => { setPlaying(false); setT(i) }}
            soil={soil}
            metric={metric}
            use={use}
          />
        </div>

        <SourceNote
          details={(
            <ul className="list-disc space-y-1 pl-5">
              <li>기상: 기상청 단기예보를 시군구 대표 지점 {weather?.point_count ?? '약 220'}곳에서 받아 거리 가중으로 사이를 채운 그림입니다. 골짜기·해안처럼 가까운 곳끼리 다른 날씨는 뭉개질 수 있습니다. 발표 시각 {weather ? timeLabel(weather.base) : '-'}.</li>
              <li>예보 끝 하루(3시간 간격)의 강수·바람은 기상청이 숫자 대신 단계(약한 비·보통 비·강한 비 등)로 주어, 단계의 가운데 값으로 칠했습니다.</li>
              <li>토양(시군구): 흙토람 농경지 화학성 통계(시군구별 성분 구간 면적)입니다. 색은 구간 가운데 값을 면적으로 평균한 추정값이고, 오른쪽 패널의 막대가 원래 구간 면적입니다.</li>
              <li>토양(필지): 확대하면 팜맵 농경지 경계에 그 필지의 가장 최근 토양검정값(흙토람 토양검정, 2023년 이후)을 칠합니다. 검정을 받지 않은 필지는 칠하지 않습니다. 색 구간은 밭 기준(유효규산은 논)입니다.</li>
            </ul>
          )}
        >
          기상청 단기예보(공공데이터포털) · {soil?.meta.source ?? '농촌진흥청 국립농업과학원 농경지화학성 통계정보'}({soil?.meta.license ?? '공공누리 제4유형'}) · 흙토람 토양검정 · 농식품 팜맵(농정원) · 행정 경계 통계청 SGIS · 배경 지도 OpenStreetMap
        </SourceNote>
    </PageFrame>
  )
}

