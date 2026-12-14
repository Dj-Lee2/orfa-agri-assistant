import type { FertilizerPrescriptionItem } from '@/types/dashboard'
import { apiFetch, ERROR_LIST_RESPONSE, type DetailResponse, type ListResponse } from './core'

type CropListResponse = ListResponse<{ code: string; name: string; category: string }>

type FertilizerPrescriptionResponse = DetailResponse<FertilizerPrescriptionItem>

export async function fetchCropList(category?: string, keyword?: string): Promise<CropListResponse> {
  const params = new URLSearchParams()
  if (category) params.set('category', category)
  if (keyword) params.set('keyword', keyword)
  return apiFetch<CropListResponse>(`/api/fertilizer/crops?${params}`, ERROR_LIST_RESPONSE)
}

export async function fetchFertilizerPrescription(params: {
  pnuCode: string
  cropCode: string
  riceQltCode?: string
  animixRatioCattl?: number
  animixRatioPig?: number
  animixRatioChick?: number
  animixRatioSawdust?: number
}): Promise<FertilizerPrescriptionResponse> {
  const sp = new URLSearchParams({
    pnu_code: params.pnuCode,
    crop_code: params.cropCode,
  })
  if (params.riceQltCode) sp.set('rice_qlt_code', params.riceQltCode)
  if (params.animixRatioCattl !== undefined) sp.set('animix_ratio_cattl', String(params.animixRatioCattl))
  if (params.animixRatioPig !== undefined) sp.set('animix_ratio_pig', String(params.animixRatioPig))
  if (params.animixRatioChick !== undefined) sp.set('animix_ratio_chick', String(params.animixRatioChick))
  if (params.animixRatioSawdust !== undefined) sp.set('animix_ratio_sawdust', String(params.animixRatioSawdust))
  return apiFetch<FertilizerPrescriptionResponse>(`/api/fertilizer/prescription?${sp}`, { status: 'error', message: '비료 처방을 불러오지 못했습니다.', item: null })
}
