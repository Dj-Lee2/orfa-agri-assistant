import { apiFetch, ERROR_LIST_RESPONSE, type ApiStatus, type DetailResponse, type ListResponse } from './core'

type SectionBlock = { title: string; content: string }

type PestApiItem = {
  id: number
  crop_name: string
  pest_name: string
  summary: string
  sections: SectionBlock[] | string
  registered_at?: string
}

type PestDetailItem = PestApiItem & { registered_at: string; sections: SectionBlock[] }

type CropApiItem = {
  id: number
  crop_name: string
  variety_name: string
  summary: string
  sections: SectionBlock[] | string
  registered_at?: string
}

type CropDetailItem = CropApiItem & { registered_at: string; sections: SectionBlock[] }

type CropCategoryResponse = {
  status?: ApiStatus
  message?: string
  crops?: string[]
  categories?: string[]
}

type PestCropsResponse = {
  status?: ApiStatus
  message?: string
  crops?: string[]
}

export async function fetchPestList(params: { crop?: string; q?: string; page?: number; page_size?: number } = {}): Promise<ListResponse<PestApiItem>> {
  const sp = new URLSearchParams()
  if (params.crop) sp.set('crop', params.crop)
  if (params.q) sp.set('q', params.q)
  if (params.page) sp.set('page', String(params.page))
  if (params.page_size) sp.set('page_size', String(params.page_size))
  return apiFetch<ListResponse<PestApiItem>>(`/api/pest/list?${sp}`, ERROR_LIST_RESPONSE)
}

export async function fetchPestDetail(id: number): Promise<DetailResponse<PestDetailItem>> {
  return apiFetch<DetailResponse<PestDetailItem>>(`/api/pest/detail/${id}`, { status: 'error', message: '상세 정보를 불러오지 못했습니다.', item: null })
}

export async function fetchPestCrops(): Promise<PestCropsResponse> {
  return apiFetch<PestCropsResponse>('/api/pest/crops', { crops: [] })
}

export async function fetchCropDbList(params: { crop?: string; q?: string; page?: number; page_size?: number } = {}): Promise<ListResponse<CropApiItem>> {
  const sp = new URLSearchParams()
  if (params.crop) sp.set('crop', params.crop)
  if (params.q) sp.set('q', params.q)
  if (params.page) sp.set('page', String(params.page))
  if (params.page_size) sp.set('page_size', String(params.page_size))
  return apiFetch<ListResponse<CropApiItem>>(`/api/crop/list?${sp}`, ERROR_LIST_RESPONSE)
}

export async function fetchCropDetail(id: number): Promise<DetailResponse<CropDetailItem>> {
  return apiFetch<DetailResponse<CropDetailItem>>(`/api/crop/detail/${id}`, { status: 'error', message: '상세 정보를 불러오지 못했습니다.', item: null })
}

export async function fetchCropCategories(): Promise<CropCategoryResponse> {
  return apiFetch<CropCategoryResponse>('/api/crop/categories', { categories: [] })
}
