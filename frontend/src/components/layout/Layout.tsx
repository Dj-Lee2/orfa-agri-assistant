import { useEffect, type CSSProperties } from 'react'
import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { Info, Menu, SquarePen } from 'lucide-react'
import { MOBILE_SIDEBAR_ID, SidebarInset, SidebarProvider, useSidebar } from '@/components/ui/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useChatStore } from '@/stores/chatStore'
import Sidebar from './Sidebar'
import InfoDialog from './InfoDialog'

const SIDEBAR_STATE_KEY = 'orfa.sidebar.open'

// 휴대폰 서랍은 openMobile로 따로 열리므로, 처음 연 화면이 휴대폰 폭이어도 PC 쪽 기억값은 그대로 읽는다.
// (예전에는 휴대폰 폭에서 false로 시작해, 창을 넓히는 순간 PC 사이드바가 '접힘'으로 저장됐다 — 2026-11 점검)
function readSidebarOpen(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STATE_KEY) !== '0'
  } catch {
    return true
  }
}

/** 머리 — 사이드바 단추만(휴대폰은 오른쪽에 새 채팅). 화면 이름은 쓰지 않는다 — 지금 위치는 사이드바가 보여 준다(2026-10-03).
 *  휴대폰은 토양건강성과 같은 햄버거(Menu 20px, 44×44, 왼쪽 8px, 머리 56px) — 2026-10-05 형님 요청으로 두 사이트를 맞춤. */
function PageHeader() {
  const navigate = useNavigate()
  const newConversation = useChatStore((s) => s.newConversation)
  const { isMobile, openMobile, toggleSidebar } = useSidebar()
  const showNewChat = isMobile

  if (isMobile) {
    return (
      <header className="orfa-app-header flex h-14 shrink-0 items-center gap-2 px-2">
        <button
          type="button"
          onClick={toggleSidebar}
          aria-label="메뉴 열기"
          aria-expanded={openMobile}
          aria-controls={MOBILE_SIDEBAR_ID}
          className="orfa-press grid size-11 min-w-11 place-items-center rounded-[6px] text-[var(--orfa-ink-soft)] hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Menu size={20} aria-hidden="true" />
        </button>
        <div className="ml-auto flex items-center gap-1">
          <InfoDialog />
          <Tooltip>
            <TooltipTrigger render={(
              <button
                type="button"
                onClick={() => {
                  newConversation()
                  navigate('/chat')
                }}
                aria-label="새 채팅"
                className="orfa-press grid size-11 place-items-center rounded-[6px] text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            )}>
              <SquarePen className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">새 채팅</TooltipContent>
          </Tooltip>
        </div>
      </header>
    )
  }

  return (
    <header className="orfa-app-header flex h-16 shrink-0 items-center gap-2 px-4 transition-[height] duration-200 ease-linear group-has-data-[collapsible=icon]/sidebar-wrapper:h-12 motion-reduce:transition-none">
      {/* 사이드바 열고 닫기 단추는 사이드바 머리(브랜드 옆)로 옮겼다. 빈 머리 띠에는 사이트 안내(2026-11 형님 지시). */}
      <InfoDialog
        trigger={(
          <button
            type="button"
            className="orfa-press -ml-1 inline-flex h-10 items-center gap-2 rounded-[var(--orfa-radius-control)] px-3 text-[1rem] text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-ink)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Info className="size-4" strokeWidth={1.8} aria-hidden="true" />
            <span className="font-medium text-[var(--orfa-ink)]">사이트 안내</span>
            <span className="text-[var(--orfa-faint)]">기능·출처·등록 매뉴얼</span>
          </button>
        )}
      />
      <div className="ml-auto flex items-center gap-1">
        {showNewChat ? (
          <Tooltip>
            <TooltipTrigger render={(
              <button
                type="button"
                onClick={() => {
                  newConversation()
                  navigate('/chat')
                }}
                aria-label="새 채팅"
                className="orfa-press grid size-9 place-items-center rounded-md text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            )}>
              <SquarePen className="size-[18px]" strokeWidth={1.8} aria-hidden="true" />
            </TooltipTrigger>
            <TooltipContent side="bottom">새 채팅</TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </header>
  )
}

/** 휴대폰에서 다른 화면으로 가면 서랍을 닫는다. */
function CloseMobileDrawerOnNavigate() {
  const { pathname } = useLocation()
  const { isMobile, setOpenMobile } = useSidebar()
  useEffect(() => {
    if (isMobile) setOpenMobile(false)
  }, [pathname, isMobile, setOpenMobile])
  return null
}

/** '/' 키 — 지금 화면의 검색칸(없으면 채팅 입력창)으로 바로 간다. 글을 쓰는 중에는 가로채지 않는다. */
const SEARCH_SHORTCUT_TARGETS = 'main input[type="search"]:not([disabled]), main #scienceon-query, main #weather-region-pick, main textarea[aria-label="메시지 입력"]'

function useSearchShortcut() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return
      const active = document.activeElement as HTMLElement | null
      if (active && (active.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(active.tagName))) return
      const target = [...document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(SEARCH_SHORTCUT_TARGETS)]
        .find((element) => element.offsetParent !== null)
      if (!target) return
      event.preventDefault()
      target.focus()
      if ('select' in target && target.value) target.select()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [])
}

export default function Layout() {
  useSearchShortcut()
  // 탭 복귀 시 대화 목록 다시 읽기(휴대폰 브라우저 절전 대응)
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') useChatStore.getState().loadConversations()
    }
    document.addEventListener('visibilitychange', handleVisibility)
    return () => document.removeEventListener('visibilitychange', handleVisibility)
  }, [])

  return (
    <SidebarProvider
      defaultOpen={readSidebarOpen()}
      className="orfa-theme-shell orfa-toss-shell h-dvh min-h-0 overflow-hidden text-[var(--orfa-ink)]"
      style={{ '--sidebar-width': 'calc(16.5rem + 20px)', '--sidebar-width-icon': 'calc(3rem + 16px)' } as CSSProperties}
    >
      <SidebarStatePersist />
      <CloseMobileDrawerOnNavigate />
      <a
        href="#orfa-main"
        onClick={(event) => {
          event.preventDefault()
          document.getElementById('orfa-main')?.focus()
        }}
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[100] focus:rounded-lg focus:bg-background focus:px-4 focus:py-3 focus:text-label focus:font-semibold focus:text-foreground focus:shadow-md focus:outline-none focus:ring-2 focus:ring-ring"
      >
        본문으로 건너뛰기
      </a>
      <Sidebar />
      <SidebarInset className="orfa-main-content min-w-0 overflow-hidden">
        <PageHeader />
        <div id="orfa-main" tabIndex={-1} className="min-h-0 flex-1 overflow-hidden outline-none">
          <Outlet />
        </div>
      </SidebarInset>
    </SidebarProvider>
  )
}

/** 데스크톱에서 열고 닫은 상태를 기억한다(다음 방문 때 그대로). */
function SidebarStatePersist() {
  const { open, isMobile } = useSidebar()
  useEffect(() => {
    if (isMobile) return
    try {
      window.localStorage.setItem(SIDEBAR_STATE_KEY, open ? '1' : '0')
    } catch { /* 저장 못 하면 매번 펼친 상태로 시작 */ }
  }, [open, isMobile])
  return null
}
