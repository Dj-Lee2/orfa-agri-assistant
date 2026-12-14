// 비료 처방 노드 흐름이 부르는 자료 — 리의 토양검정 필지, 작물 이름 찾기, 처방(흙토람 비료사용처방).
// 앞 요청이 늦게 와도 뒤 화면을 덮지 않게 요청마다 cancelled로 막고, 열쇠(key)가 같은 응답만 쓴다.
import { useEffect, useMemo, useState } from 'react'
import { fetchCropList, fetchFertilizerPrescription, fetchSoilScore } from '@/api/dashboard'
import type { FertilizerPrescriptionItem } from '@/types/dashboard'
import { parcelsFrom, type SoilParcel } from '@/lib/soil-parcels'
import type { FertilizerResponse } from '@/lib/fertilizer-calculations'
import type { FlowRegion } from '@/lib/fertilizer-flow'

export type ParcelsState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'error'; message: string; retry: () => void }
  | { status: 'empty' }
  | { status: 'ok'; parcels: SoilParcel[] }

/** 리 하나의 토양검정 필지(필지마다 가장 최근 검정) */
export function useSoilParcels(region: FlowRegion | null): ParcelsState {
  const [reload, setReload] = useState(0)
  const [state, setState] = useState<{ key: string; parcels: SoilParcel[]; error: string | null } | null>(null)
  const key = region ? `${region.code}:${reload}` : ''
  useEffect(() => {
    if (!region) return
    let cancelled = false
    fetchSoilScore(region.code, { fetchAll: true })
      .then((data) => {
        if (cancelled) return
        if (data.status === 'error') setState({ key, parcels: [], error: data.message || '토양검정 필지를 불러오지 못했습니다.' })
        else setState({ key, parcels: parcelsFrom(data.items ?? [], region.label), error: null })
      })
      .catch(() => { if (!cancelled) setState({ key, parcels: [], error: '네트워크 상태를 확인한 뒤 다시 불러와 주세요.' }) })
    return () => { cancelled = true }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!region) return { status: 'idle' }
  if (!state || state.key !== key) return { status: 'loading' }
  if (state.error) return { status: 'error', message: state.error, retry: () => setReload((n) => n + 1) }
  if (!state.parcels.length) return { status: 'empty' }
  return { status: 'ok', parcels: state.parcels }
}

export type CropChoice = { code: string; name: string; category: string }

/** 작물 이름 찾기(흙토람 작물코드 496종) — 두 글자부터가 아니라 한 글자부터('벼') */
export function useCropSearch(query: string) {
  const q = query.trim()
  const [state, setState] = useState<{ q: string; items: CropChoice[]; failed: boolean }>({ q: '', items: [], failed: false })
  useEffect(() => {
    if (!q) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      fetchCropList('', q)
        .then((res) => { if (!cancelled) setState({ q, items: res.items ?? [], failed: res.status === 'error' }) })
        .catch(() => { if (!cancelled) setState({ q, items: [], failed: true }) })
    }, 180)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [q])
  return { searching: Boolean(q) && state.q !== q, items: q && state.q === q ? state.items : [], failed: q && state.q === q ? state.failed : false }
}

export type PrescriptionParams = {
  pnuCode: string
  cropCode: string
  riceQltCode: string
  animixRatioCattl: number
  animixRatioPig: number
  animixRatioChick: number
  animixRatioSawdust: number
}

export type PrescriptionState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'ok'; item: FertilizerPrescriptionItem }
  | { status: 'unsupported'; message: string }
  | { status: 'error'; message: string; retry: () => void }

/** 필지·작물이 정해지면 바로 처방을 받는다. 혼합비를 고치는 동안은 0.3초 기다렸다가 한 번만 */
export function usePrescription(params: PrescriptionParams | null): PrescriptionState {
  const [reload, setReload] = useState(0)
  const key = useMemo(() => (params ? `${JSON.stringify(params)}:${reload}` : ''), [params, reload])
  const [state, setState] = useState<{ key: string; result: Exclude<PrescriptionState, { status: 'idle' | 'loading' | 'error' }> | { status: 'error'; message: string } } | null>(null)
  useEffect(() => {
    if (!params) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      fetchFertilizerPrescription(params)
        .then((response) => {
          const res = response as FertilizerResponse
          if (cancelled) return
          if (res.status === 'ok' && res.item) setState({ key, result: { status: 'ok', item: res.item } })
          else if (res.status === 'unsupported') setState({ key, result: { status: 'unsupported', message: res.message || '이 필지와 작물 조합에는 공식 처방 자료가 없습니다.' } })
          else setState({ key, result: { status: 'error', message: res.message || '처방을 받지 못했습니다.' } })
        })
        .catch(() => { if (!cancelled) setState({ key, result: { status: 'error', message: '처방을 받는 중 네트워크 오류가 났습니다.' } }) })
    }, 300)
    return () => { cancelled = true; window.clearTimeout(timer) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  if (!params) return { status: 'idle' }
  if (!state || state.key !== key) return { status: 'loading' }
  if (state.result.status === 'error') return { status: 'error', message: state.result.message, retry: () => setReload((n) => n + 1) }
  return state.result
}
