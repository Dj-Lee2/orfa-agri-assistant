import type { ComponentType } from 'react'
import {
  BarChart3, BookOpenText, Bug, CalendarDays, Cloud, ExternalLink, FlaskConical, HandCoins, Leaf, Library, Map as MapIcon, NotebookPen, Shovel, Sprout, Stethoscope, TrendingUp,
} from 'lucide-react'

export type NavIcon = ComponentType<{ className?: string; strokeWidth?: number; 'aria-hidden'?: boolean | 'true' | 'false' }>

export type NavItem = {
  label: string
  href: string
  icon: NavIcon
  activePaths: string[]
  /** 외부 형제 사이트 — 새 탭으로 연다 */
  external?: boolean
}

export type NavSection = {
  id: 'farm' | 'records' | 'market' | 'library'
  label: string
  icon: NavIcon
  items: NavItem[]
  /** 처음 열 때 접어 두는 묶음 — 지금 화면이 이 묶음 안이면 펼친다 */
  startCollapsed?: boolean
}

/** 처음에 펼쳐 둘 묶음 id — startCollapsed 묶음은 빼되, 지금 화면이 든 묶음은 늘 펼친다 */
export function initialOpenSections(sections: NavSection[], currentSection?: string): Set<string> {
  return new Set(sections.filter((section) => !section.startCollapsed || section.id === currentSection).map((section) => section.id))
}

/** 농산물 시세 = 형제 사이트 팜나우 시세표(2026-10-04 형님 지시 — ORFA 시세 화면 대신). */
export const FARMNOW_MARKET_URL = 'https://farmnow.tech/market.html'

/** 시세 예측 = 형제 사이트 '농산물 가격 예측'(cost.orfa.shop) — 품목별 앞으로의 도매가 예측(2026-11 형님 지시, 농산물 시세 바로 아래). */
export const COST_FORECAST_URL = 'https://cost.orfa.shop'

/** 지원사업 = 형제 사이트 지원모아의 '모집 공고 · 대상 농업인' 보기(2026-10-03 형님 지정 주소). */
export const JIWONMOA_FARMER_URL = 'https://jiwonmoa.orfa.shop/#tab=open&au=%EB%86%8D%EC%97%85%EC%9D%B8'

/**
 * 메뉴 묶음 — 과업 기준 넷(2026-11 형님 결정, UX 점검 시안 B): 판단 · 계획·기록 · 찾아보기 · 다른 사이트.
 * 묶음마다 4개 이하. 사이드바에서 접고 펼친다 — 처음엔 '재배 판단'·'계획·기록'만 펼치고 '찾아보기'·'다른 사이트'는 접는다
 * (2026-11-16 형님 결정: 모두 펼치면 메뉴 항목 14개(묶음 이름까지 18줄)가 대화 기록을 화면 밖으로 민다).
 * 사이드바·사이트 안내가 같은 이름을 쓴다.
 */
export const NAV_SECTIONS: NavSection[] = [
  {
    id: 'farm',
    label: '재배 판단',
    icon: Sprout,
    items: [
      { label: '환경 지도', href: '/map', icon: MapIcon, activePaths: ['/map'] },
      { label: '기상 조회', href: '/weather', icon: Cloud, activePaths: ['/weather'] },
      { label: '토양 검정', href: '/soil', icon: Shovel, activePaths: ['/soil'] },
      { label: '비료 처방', href: '/fertilizer', icon: Stethoscope, activePaths: ['/fertilizer'] },
    ],
  },
  {
    id: 'records',
    label: '계획·기록',
    icon: NotebookPen,
    items: [
      { label: '작기 캘린더', href: '/calendar', icon: CalendarDays, activePaths: ['/calendar'] },
      { label: '영농 일지', href: '/diary', icon: NotebookPen, activePaths: ['/diary'] },
    ],
  },
  {
    id: 'library',
    label: '찾아보기',
    icon: Library,
    startCollapsed: true,
    items: [
      { label: '작물·병해충', href: '/crop', icon: Sprout, activePaths: ['/crop', '/pest'] },
      { label: '유기농업자재', href: '/materials', icon: Leaf, activePaths: ['/materials'] },
      { label: '유기 방제 수단', href: '/pest-control', icon: Bug, activePaths: ['/pest-control'] },
      { label: '논문·연구자료', href: '/research', icon: BookOpenText, activePaths: ['/research'] },
    ],
  },
  {
    // 누르면 오파를 떠나는 형제 사이트만 — 새 창(바깥 화살표)
    id: 'market',
    label: '다른 사이트',
    icon: ExternalLink,
    startCollapsed: true,
    items: [
      // 농산물 시세는 형제 사이트 팜나우 시세표로 연결(2026-10-04)
      { label: '농산물 시세', href: FARMNOW_MARKET_URL, icon: BarChart3, activePaths: [], external: true },
      // 시세 예측은 형제 사이트 cost.orfa.shop으로 연결(2026-11, 메뉴 이름은 형님 결정)
      { label: '시세 예측', href: COST_FORECAST_URL, icon: TrendingUp, activePaths: [], external: true },
      // 지원사업은 형제 사이트 지원모아로 연결(2026-10-03)
      { label: '지원사업', href: JIWONMOA_FARMER_URL, icon: HandCoins, activePaths: [], external: true },
      { label: '토양건강성 실험실', href: 'https://soil.orfa.shop', icon: FlaskConical, activePaths: [], external: true },
    ],
  },
]

export const NAV_ITEMS: NavItem[] = NAV_SECTIONS.flatMap((section) => section.items)

