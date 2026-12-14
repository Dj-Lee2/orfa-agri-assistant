import { lazyPage } from './lib/lazy-page'

// 화면 조각(지연 로드). 주소 → 화면 표(ROUTE_PAGES)는 App.tsx 라우트·빌드 설정의 미리 받기 표와 같게 둔다
// (tests/reload-flicker.test.ts가 셋이 맞는지 본다).
export const ChatPage = lazyPage(() => import('./components/chat/ChatPage'))
export const WeatherPage = lazyPage(() => import('./components/dashboard/WeatherPage'))
export const EnvMapPage = lazyPage(() => import('./components/dashboard/EnvMapPage'))
export const SoilPage = lazyPage(() => import('./components/dashboard/SoilPage'))
export const ParcelListPage = lazyPage(() => import('./components/parcels/ParcelListPage'))
export const ParcelDashboardPage = lazyPage(() => import('./components/parcels/ParcelDashboardPage'))
export const FertilizerPage = lazyPage(() => import('./components/dashboard/FertilizerPage'))
export const MaterialsPage = lazyPage(() => import('./components/dashboard/MaterialsPage'))
export const PestControlPage = lazyPage(() => import('./components/dashboard/PestControlPage'))
export const FarmDiaryPage = lazyPage(() => import('./components/dashboard/FarmDiaryPage'))
export const CropPestPage = lazyPage(() => import('./components/dashboard/CropPestPage'))
export const CalendarPage = lazyPage(() => import('./components/dashboard/calendar/CalendarPage'))
export const ResearchPage = lazyPage(() => import('./components/dashboard/ResearchPage'))
// 부품 견본(개발용) — 메뉴에는 없고 주소로만 연다.
export const SystemGallery = lazyPage(() => import('./components/system/SystemGallery'))
export const NotFoundPage = lazyPage(() => import('./components/NotFoundPage'))

const ROUTE_PAGES: Record<string, { preload: () => Promise<void> }> = {
  '/': ChatPage,
  '/chat': ChatPage,
  '/map': EnvMapPage,
  '/weather': WeatherPage,
  '/soil': SoilPage,
  '/farm': ParcelListPage,
  '/farm/*': ParcelDashboardPage,
  '/fertilizer': FertilizerPage,
  '/materials': MaterialsPage,
  '/pest-control': PestControlPage,
  '/diary': FarmDiaryPage,
  '/crop': CropPestPage,
  '/calendar': CalendarPage,
  '/research': ResearchPage,
}

/** 지금 주소의 화면 조각을 받는다(없는 주소·넘기는 주소는 바로 끝남). */
export function preloadRoutePage(pathname: string): Promise<void> {
  const path = pathname.replace(/\/+$/, '') || '/'
  const page = ROUTE_PAGES[path] ?? (path.startsWith('/farm/') ? ROUTE_PAGES['/farm/*'] : undefined)
  return page ? page.preload() : Promise.resolve()
}
