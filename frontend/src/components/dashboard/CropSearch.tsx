import type { ReactNode } from 'react'
import EntitySearch from '../common/EntitySearch'
import type { EntityItem, EntitySearchConfig } from '../common/EntitySearch'
import { fetchCropDbList, fetchCropDetail, fetchCropCategories } from '../../api/dashboard'

type CropApiItem = {
  id: number
  crop_name: string
  variety_name: string
  summary: string
  sections: EntityItem['sections']
  registered_at?: string
}

function mapCropItem(item: CropApiItem): EntityItem {
  return {
    id: item.id,
    cropName: item.crop_name,
    title: item.variety_name || item.crop_name || '작물 정보',
    subtitle: item.crop_name && item.variety_name ? item.crop_name : undefined,
    summary: item.summary || '',
    sections: item.sections,
    registeredAt: item.registered_at,
  }
}

const cropSearchConfig: EntitySearchConfig = {
  kind: 'crop',
  pageLabel: '작물 정보',
  resultLabel: '작물',
  searchPlaceholder: '상추, 고추, 벼',
  categoryLabel: '작물 필터',
  sourceLabel: '농업기술 정보',
  historicalNotice: {
    dataDate: '2019-09-25',
    source: '농림수산식품교육문화정보원 작물농업 공개데이터',
    notice: '과거 공개자료 기반 참고정보입니다. 현재 품종 등록·재배 정보는 최신 공식자료를 다시 확인해 주세요.',
  },
  emptyTitle: '등록된 작물 정보가 아직 없습니다',
  emptyBody: '작물 재배 자료가 준비되면 품종·관리 정보가 표시됩니다.',
  emptySteps: [
    '작물명은 한두 단어로 줄여 검색해 보세요.',
    '작물 필터를 전체로 바꾸고 다시 확인해 보세요.',
    '비료 처방이 목적이면 비료 처방 화면에서 작물을 직접 검색해 보세요.',
  ],
  fetchCategories: async () => {
    const data = await fetchCropCategories()
    return data.crops ?? data.categories ?? []
  },
  fetchList: async (params) => {
    const data = await fetchCropDbList(params)
    return {
      status: data.status,
      message: data.message,
      items: (data.items || []).map((item) => mapCropItem(item as CropApiItem)),
      total: data.total,
    }
  },
  fetchDetail: async (id) => {
    const data = await fetchCropDetail(id)
    return {
      status: data.status,
      message: data.message,
      item: data.item ? mapCropItem(data.item as CropApiItem) : null,
    }
  },
}

export default function CropSearch({ toolbarStart }: { toolbarStart?: ReactNode }) {
  return <EntitySearch config={cropSearchConfig} toolbarStart={toolbarStart} />
}
