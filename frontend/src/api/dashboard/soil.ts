import type { SoilItem, SoilScoreSummary } from '@/types/dashboard'
import { apiFetch, ERROR_LIST_RESPONSE, type ListResponse } from './core'

type SoilResponse = ListResponse<SoilItem> & {
  count?: number
  // /api/soil/score 의 지역 평균 요약 — 토양 검정 필지 상세의 '지역 평균'이 쓴다.
  summary?: SoilScoreSummary | null
}

export async function fetchSoilScore(stdgCd: string, options: { fetchAll?: boolean } = {}): Promise<SoilResponse> {
  const sp = new URLSearchParams({ stdg_cd: stdgCd })
  if (options.fetchAll) sp.set('fetch_all', 'true')
  return apiFetch<SoilResponse>(`/api/soil/score?${sp}`, ERROR_LIST_RESPONSE)
}
