import type { AddressItem } from '@/types/dashboard'
import { apiFetch, type ItemsResponse } from './core'

export async function fetchSido(): Promise<ItemsResponse<AddressItem>> {
  return apiFetch<ItemsResponse<AddressItem>>('/api/address/sido', { items: [] })
}

export async function fetchSigungu(sidoName: string): Promise<ItemsResponse<AddressItem>> {
  return apiFetch<ItemsResponse<AddressItem>>(`/api/address/sigungu?sido_name=${encodeURIComponent(sidoName)}`, { items: [] })
}

/** leafOnly: 토양검정을 바로 조회할 수 있는 단위(리, 또는 리가 없는 동)만 */
export async function fetchAddressSearch(query: string, options: { leafOnly?: boolean } = {}): Promise<ItemsResponse<AddressItem>> {
  const leaf = options.leafOnly ? '&leaf=true' : ''
  return apiFetch<ItemsResponse<AddressItem>>(`/api/address/search?q=${encodeURIComponent(query)}${leaf}`, { items: [] })
}
