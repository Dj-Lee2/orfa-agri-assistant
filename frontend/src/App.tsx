import { Suspense, useEffect } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { TooltipProvider } from '@/components/ui/tooltip'
import Layout from './components/layout/Layout'
import { FARMNOW_MARKET_URL, JIWONMOA_FARMER_URL } from './components/layout/nav-items'
import { AppErrorBoundary } from './components/AppErrorBoundary'
import {
  CalendarPage, ChatPage, CropPestPage, EnvMapPage, FarmDiaryPage, FertilizerPage, MaterialsPage, NotFoundPage,
  ParcelDashboardPage, ParcelListPage, PestControlPage, ResearchPage, SoilPage, SystemGallery, WeatherPage,
} from './app-pages'

// 챗은 기본 랜딩이지만 assistant-ui 런타임(gzip ~128KB)이 무거워서,
// 다른 화면으로 들어오면 그 화면이 다 뜬 뒤 쉬는 틈에 미리 받는다(2026-11 기술 점검 — 기상·토양 화면도 첫 로딩에
// 채팅 청크를 받아 JS가 약 40% 무거웠다). 지금 주소의 화면은 main.tsx가 먼저 받은 뒤 그린다.
function isChatPath(pathname: string) {
  return pathname === '/' || pathname === '/chat'
}

// load 직후엔 화면 자료·글꼴을 아직 받는 중이라, 몇 초 뒤 쉬는 틈에 받는다. 데이터 절약 모드면 미리 받지 않는다.
const CHAT_PREFETCH_DELAY_MS = 5000

function prefetchChatWhenIdle() {
  const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData
  if (saveData) return
  const run = () => window.setTimeout(() => {
    const idle = (window as Window & { requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number }).requestIdleCallback
    if (idle) idle(() => void ChatPage.preload(), { timeout: 5000 })
    else void ChatPage.preload()
  }, CHAT_PREFETCH_DELAY_MS)
  if (document.readyState === 'complete') run()
  else window.addEventListener('load', run, { once: true })
}

if (typeof window !== 'undefined' && !isChatPath(window.location.pathname)) prefetchChatWhenIdle()

type PageLoaderProps = {
  pageLabel: string
}

/** 바깥 주소로 넘김 — 뒤로 가기에 옛 주소가 남지 않게 replace */
function ExternalRedirect({ to, label }: { to: string; label: string }) {
  useEffect(() => { window.location.replace(to) }, [to])
  return <PageLoader pageLabel={label} />
}

function PageLoader({ pageLabel }: PageLoaderProps) {
  // 화면 조각을 받는 동안(보통 0.1~0.3초) 아무것도 그리지 않는다 — 예전엔 흰 바탕 + 가운데 상자
  // '○○ 화면을 준비하는 중입니다'가 새로고침마다 잠깐 번쩍여 다른 페이지처럼 보였다(2026-11 형님 지적).
  // 0.8초 넘게 걸릴 때만(느린 망) 작은 회전 표시가 나타난다. 읽기 프로그램에는 처음부터 알린다.
  return (
    <div role="status" aria-live="polite" className="flex h-full min-h-[320px] items-center justify-center px-4">
      <span className="sr-only">{pageLabel} 화면을 불러오는 중</span>
      <div
        aria-hidden="true"
        className="orfa-late-reveal h-6 w-6 rounded-[var(--orfa-radius-control)] border-2 border-[var(--orfa-line)] border-t-[var(--orfa-brand)]"
      />
    </div>
  )
}

function App() {
  return (
    <TooltipProvider>
      <AppErrorBoundary>
        <BrowserRouter>
          <Routes>
            <Route element={<Layout />}>
              <Route path="/" element={<Suspense fallback={<PageLoader pageLabel="채팅" />}><ChatPage /></Suspense>} />
              <Route path="/chat" element={<Suspense fallback={<PageLoader pageLabel="채팅" />}><ChatPage /></Suspense>} />
              <Route path="/dashboard" element={<Navigate to="/" replace />} />
              <Route path="/map" element={<Suspense fallback={<PageLoader pageLabel="농업 환경 지도" />}><EnvMapPage /></Suspense>} />
              <Route path="/weather" element={<Suspense fallback={<PageLoader pageLabel="기상 조회" />}><WeatherPage /></Suspense>} />
              <Route path="/soil" element={<Suspense fallback={<PageLoader pageLabel="토양 검정" />}><SoilPage /></Suspense>} />
              <Route path="/farm" element={<Suspense fallback={<PageLoader pageLabel="내 필지" />}><ParcelListPage /></Suspense>} />
              <Route path="/farm/:farmId/:lot" element={<Suspense fallback={<PageLoader pageLabel="필지 대시보드" />}><ParcelDashboardPage /></Suspense>} />
              <Route path="/fertilizer" element={<Suspense fallback={<PageLoader pageLabel="비료 처방" />}><FertilizerPage /></Suspense>} />
              <Route path="/materials" element={<Suspense fallback={<PageLoader pageLabel="유기농업자재 조회" />}><MaterialsPage /></Suspense>} />
              <Route path="/pest-control" element={<Suspense fallback={<PageLoader pageLabel="유기 방제 수단" />}><PestControlPage /></Suspense>} />
              <Route path="/diary" element={<Suspense fallback={<PageLoader pageLabel="영농 일지" />}><FarmDiaryPage /></Suspense>} />
              <Route path="/crop" element={<Suspense fallback={<PageLoader pageLabel="작물·병해충" />}><CropPestPage /></Suspense>} />
              <Route path="/pest" element={<Navigate to="/crop?tab=pest" replace />} />
              <Route path="/calendar" element={<Suspense fallback={<PageLoader pageLabel="작기 캘린더" />}><CalendarPage /></Suspense>} />
              {/* 시세는 팜나우로(2026-10-04) — 옛 주소·채팅 답변의 출처 링크도 그대로 넘어간다 */}
              <Route path="/price" element={<ExternalRedirect to={FARMNOW_MARKET_URL} label="팜나우 시세" />} />
              {/* 지원사업은 형제 사이트 지원모아로 옮겼다(2026-10-03) — 옛 주소·즐겨찾기는 그곳으로 보낸다 */}
              <Route path="/benefits" element={<ExternalRedirect to={JIWONMOA_FARMER_URL} label="지원모아" />} />
              <Route path="/notes" element={<Navigate to="/research" replace />} />
              <Route path="/research" element={<Suspense fallback={<PageLoader pageLabel="논문·연구자료" />}><ResearchPage /></Suspense>} />
              <Route path="/__ui" element={<Suspense fallback={<PageLoader pageLabel="부품 견본" />}><SystemGallery /></Suspense>} />
              <Route path="*" element={<Suspense fallback={<PageLoader pageLabel="없는 화면" />}><NotFoundPage /></Suspense>} />
            </Route>
          </Routes>
        </BrowserRouter>
      </AppErrorBoundary>
    </TooltipProvider>
  )
}

export default App
