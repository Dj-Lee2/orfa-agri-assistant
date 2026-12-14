import type { ReactNode } from 'react'
import EntitySearch from '../common/EntitySearch'
import type { EntityItem, EntitySearchConfig } from '../common/EntitySearch'
import { fetchPestList, fetchPestDetail, fetchPestCrops } from '../../api/dashboard'

type PestApiItem = {
  id: number
  crop_name: string
  pest_name: string
  summary: string
  sections: EntityItem['sections']
  registered_at?: string
}

function mapPestItem(item: PestApiItem): EntityItem {
  return {
    id: item.id,
    cropName: item.crop_name,
    title: item.pest_name || '병해충 정보',
    subtitle: item.crop_name,
    summary: item.summary || '',
    sections: item.sections,
    registeredAt: item.registered_at,
  }
}

const pestSearchConfig: EntitySearchConfig = {
  kind: 'pest',
  pageLabel: '병해충',
  resultLabel: '병해충',
  searchPlaceholder: '노균병, 진딧물, 잎마름',
  categoryLabel: '작물 필터',
  sourceLabel: '병해충 예찰·방제 정보',
  historicalNotice: {
    dataDate: '2019-09-25',
    source: '농림수산식품교육문화정보원 작물농업 공개데이터',
    notice: '과거 공개자료 기반 참고정보입니다. 현재 발생·방제·등록약제 현황은 최신 공식자료를 다시 확인해 주세요.',
  },
  emptyTitle: '등록된 병해충 정보가 아직 없습니다',
  emptyBody: '자료가 준비되면 작물별 병해충 정보와 관리 요약이 표시됩니다.',
  emptySteps: [
    '병해충 이름이나 증상 키워드를 한두 단어로 줄여 검색해 보세요.',
    '작물 필터를 전체로 바꾸거나 작물명만 선택해 보세요.',
    '증상명이 불명확하면 채팅 홈에서 잎·줄기·열매 증상을 함께 질문해 보세요.',
  ],
  detailNotice: '방제·구매 판단 전에는 등록약제 라벨, 안전사용기준, 유기농 허용자재 여부를 우선 확인하세요.',
  allowStructuredFallback: true,
  sectionTaxonomy: [
    { label: '친환경 방제', keywords: ['친환경', '방제', '유기', '관리', '약제'], highlight: true },
    { label: '증상', keywords: ['증상', '병징', '피해', '특징'] },
    { label: '발생조건', keywords: ['발생', '조건', '환경', '시기'] },
    { label: '경종적 예방', keywords: ['예방', '경종', '재배', '위생'] },
    { label: '유기농업자재', keywords: ['유기농업자재', '자재', '허용자재', '등록약제'] },
  ],
  fetchCategories: async () => {
    const data = await fetchPestCrops()
    return data.crops ?? []
  },
  fetchList: async (params) => {
    const data = await fetchPestList(params)
    return {
      status: data.status,
      message: data.message,
      items: (data.items || []).map((item) => mapPestItem(item as PestApiItem)),
      total: data.total,
    }
  },
  fetchDetail: async (id) => {
    const data = await fetchPestDetail(id)
    return {
      status: data.status,
      message: data.message,
      item: data.item ? mapPestItem(data.item as PestApiItem) : null,
    }
  },
}

export default function PestSearch({ toolbarStart }: { toolbarStart?: ReactNode }) {
  return <EntitySearch config={pestSearchConfig} toolbarStart={toolbarStart} />
}
