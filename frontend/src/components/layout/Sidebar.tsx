import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactElement } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import {
  MapPinPlus, MessageSquare, MoreHorizontal, PanelLeftClose, Pencil, Pin, PinOff, Search, SquarePen, Trash2,
} from 'lucide-react'
import {
  Sidebar as SidebarRoot,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInput,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from '@/components/ui/sidebar'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useCalendarEnabled } from '@/lib/use-calendar-enabled'
import { readFarmStore } from '@/lib/farm-store'
import { readSavedConversationId, useChatStore } from '@/stores/chatStore'
import type { Conversation } from '@/types/chat'
import BranchedMenu from './BranchedMenu'
import BrandMark from '@/components/system/BrandMark'
import { NAV_SECTIONS, initialOpenSections } from './nav-items'
import { isCommitEnter } from '@/lib/ime'
import { CONVERSATION_STATUS, isKeyboardActivation, neighborAfterRemoval } from './conversation-focus'
import { useUndoableRemoval } from '@/lib/use-undoable-removal'
import { UndoStatus } from '@/components/common/UndoStatus'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'

/** 메뉴 글줄 — 아이콘 16px, 글 15px, 높이 32px(휴대폰 40px).
 * 접힌 아이콘 줄(레일 64px): 칸은 40px, 왼쪽 12px(묶음 여백 8 + ml-1)에 붙여 레일 한가운데. mx-auto로 가운데 맞추거나
 * 칸 폭을 전이(transition)로 줄이면 접히는 0.2초 동안 아이콘이 오른쪽으로 튀었다가 돌아온다(2026-11 형님 지적) — 그래서 transition-none. 아이콘은 칸 한가운데(안쪽 여백 0 + 가운데 맞춤),
 * 아이콘 크기는 --orfa-rail-icon(index.css) 하나로 정한다. */
const ROW = 'h-8 text-[1rem] max-md:h-10 [&_svg]:size-4 transition-none group-data-[collapsible=icon]:ml-1 group-data-[collapsible=icon]:size-10! group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:p-0! group-data-[collapsible=icon]:[&_svg]:size-(--orfa-rail-icon) group-data-[collapsible=icon]:[&>span]:hidden'
/** 레일의 필지 등록 칸(아바타 자리) — 펼침 32px, 레일 40px. 브랜드 로고는 레일에서도 32px 그대로. */
const RAIL_AVATAR = 'size-8 group-data-[collapsible=icon]:size-10'

function groupConversations(conversations: Conversation[]) {
  const groups: { label: string; items: Conversation[] }[] = [
    { label: '고정한 대화', items: conversations.filter((conversation) => conversation.pinned) },
    { label: '최근 대화', items: conversations.filter((conversation) => !conversation.pinned) },
  ]
  return groups.filter((group) => group.items.length > 0)
}

/**
 * ORFA 사이드바 — shadcn sidebar-07(아이콘으로 접히는 사이드바) 구성.
 *
 * 머리: 브랜드(누르면 새 채팅) / 몸통: 상담(새 채팅·채팅 검색) ·
 * 기능(재배 판단·계획·기록·찾아보기·다른 사이트 — 접고 펼치는 묶음) · 대화 기록(⋯ 메뉴) /
 * 바닥: 필지 등록(토양 검정의 리 찾기). 사이트 안내는 본문 위 띠. 접으면 아이콘 줄만 남고 아이콘에 마우스를 올리면 이름이 뜬다.
 */
export default function Sidebar() {
  const navigate = useNavigate()
  const location = useLocation()
  const { isMobile, setOpenMobile, state, setOpen } = useSidebar()
  const collapsedToIcons = state === 'collapsed' && !isMobile
  const calendarEnabled = useCalendarEnabled()

  const conversations = useChatStore((s) => s.conversations)
  const historyReady = useChatStore((s) => s.historyReady)
  const activeConversationId = useChatStore((s) => s.activeConversationId)
  // 새로고침 직후 열려 있던 대화를 다시 불러오는 동안에도 그 대화를 지금 위치로 표시한다 — 예전엔 0.3초쯤
  // '새 채팅'이 선택된 것처럼 보였다가 대화 줄로 옮겨 갔다(2026-11 강력 새로고침 전수 조사).
  const shownConversationId = activeConversationId ?? readSavedConversationId()
  const loadConversations = useChatStore((s) => s.loadConversations)
  const loadMessages = useChatStore((s) => s.loadMessages)
  const newConversation = useChatStore((s) => s.newConversation)
  const removeConversation = useChatStore((s) => s.removeConversation)
  const patchConversation = useChatStore((s) => s.patchConversation)
  const historyError = useChatStore((s) => s.historyError)
  const actionError = useChatStore((s) => s.actionError)
  const clearActionError = useChatStore((s) => s.clearActionError)

  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')
  const sections = useMemo(
    () => NAV_SECTIONS
      .map((section) => ({ ...section, items: section.items.filter((item) => calendarEnabled || item.href !== '/calendar') }))
      .filter((section) => section.items.length > 0),
    [calendarEnabled],
  )
  const branchSections = useMemo(
    () => sections.map((section) => ({
      id: section.id,
      label: section.label,
      children: section.items.map((item) => ({ value: item.href, label: item.label, href: item.href, icon: item.icon, external: item.external })),
    })),
    [sections],
  )
  const activeHref = sections.flatMap((section) => section.items).find((item) => item.activePaths.includes(location.pathname))?.href ?? ''
  const currentSection = sections.find((section) => section.items.some((item) => item.activePaths.includes(location.pathname)))?.id
  // 펼친 묶음 — 처음에는 '찾아보기'·'다른 사이트'만 접는다(2026-11-16 형님 결정: 대화 기록이 화면 안에 보이게). 지금 화면이 든 묶음은 늘 펼친다.
  // 접고 펼친 것은 이 화면을 쓰는 동안만 유지한다.
  const [openSections, setOpenSections] = useState<ReadonlySet<string>>(() => initialOpenSections(sections, currentSection))
  useEffect(() => {
    if (currentSection) setOpenSections((current) => (current.has(currentSection) ? current : new Set([...current, currentSection])))
  }, [currentSection])
  const setSectionOpen = (id: string, open: boolean) => {
    setOpenSections((current) => {
      const next = new Set(current)
      if (open) next.add(id)
      else next.delete(id)
      return next
    })
  }

  useEffect(() => {
    void loadConversations()
  }, [loadConversations])

  const closeOnMobile = () => {
    if (isMobile) setOpenMobile(false)
  }

  const startNewChat = () => {
    newConversation()
    navigate('/chat')
    closeOnMobile()
  }

  const openConversation = (conversationId: string) => {
    void loadMessages(conversationId)
    navigate('/chat')
    closeOnMobile()
  }

  const startRename = (conversation: Conversation) => {
    setEditingId(conversation.id)
    setEditDraft(conversation.title || '새 대화')
  }

  const commitRename = async () => {
    const id = editingId
    const title = editDraft.trim()
    setEditingId(null)
    if (!id || !title) return
    try {
      await patchConversation(id, { title })
    } catch {
      // actionError가 대화 목록 위 한 줄로 안내된다(목록은 그대로).
    }
  }

  // 고정·삭제 결과를 화면 읽기 프로그램에 한 번 알린다(눈에 보이지 않는 role=status 한 줄).
  const [historyStatus, setHistoryStatus] = useState('')
  const statusTimer = useRef<number | undefined>(undefined)
  const announce = (message: string) => {
    // 같은 문장을 연달아 알려도 다시 읽히도록 비웠다가 채운다.
    window.clearTimeout(statusTimer.current)
    setHistoryStatus('')
    statusTimer.current = window.setTimeout(() => setHistoryStatus(message), 100)
  }
  useEffect(() => () => window.clearTimeout(statusTimer.current), [])

  // 두 번째 프레임에서 옮긴다 — 휴대폰 서랍(base-ui 모달)은 초점 받은 줄이 사라지면 한 프레임 뒤 서랍 자체로 초점을 되돌리므로 그 다음에.
  const focusAfterRender = (selector: string) => {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(selector) ?? document.querySelector<HTMLElement>('[data-sidebar-new-chat]')
      target?.focus()
    }))
  }

  const togglePinned = async (conversation: Conversation, event: MouseEvent) => {
    // 키보드(또는 화면 읽기 프로그램)로 골랐거나 휴대폰 서랍(⋯가 늘 보임)일 때만 — PC 마우스 사용자의 화면은 그대로.
    const restoreFocus = isKeyboardActivation(event) || isMobile
    const pinned = !conversation.pinned
    try {
      await patchConversation(conversation.id, { pinned })
    } catch {
      // actionError가 대화 목록 위 한 줄로 안내된다(목록은 그대로).
      return
    }
    announce(pinned ? CONVERSATION_STATUS.pinned : CONVERSATION_STATUS.unpinned)
    // 줄이 다른 묶음으로 옮겨 다시 그려지므로, 옮겨 간 그 대화의 ⋯ 단추로 초점을 되돌린다.
    if (restoreFocus) focusAfterRender(`[data-conv-menu][data-conv-id="${CSS.escape(conversation.id)}"]`)
  }

  // 삭제는 확인 창 대신 5초 되돌리기(merged #37): 줄을 바로 숨기고 '대화를 지웠습니다 · 되돌리기'를 띄운 뒤, 5초가 지나거나
  // 다른 대화를 또 지우면 서버에서 지운다. 탭을 닫거나 새로고침하면(pagehide) keepalive 요청으로 바로 지운다 — 사용자가 고른
  // 동작이므로 지키고, 그 요청마저 못 가면(브라우저가 강제 종료) 대화는 그대로 남는다(잃는 것 없이 다시 지우면 됨).
  // 서버 응답(지우고 목록 다시 받기)을 기다리는 동안에도 숨겨 둔다(removingIds) — 안 그러면 잠깐 다시 보인다. 실패하면 줄이 돌아오고 actionError 한 줄.
  const [removingIds, setRemovingIds] = useState<ReadonlySet<string>>(() => new Set())
  const conversationUndo = useUndoableRemoval(({ id }, reason) => {
    setRemovingIds((current) => new Set([...current, id]))
    void removeConversation(id, { keepalive: reason === 'pagehide' }).finally(() => {
      setRemovingIds((current) => {
        const next = new Set(current)
        next.delete(id)
        return next
      })
    })
  })
  const hiddenConversationId = conversationUndo.pending?.id

  const deleteConversation = (conversation: Conversation, event: MouseEvent) => {
    const restoreFocus = isKeyboardActivation(event) || isMobile
    const shownIds = [...document.querySelectorAll<HTMLElement>('[data-conv-row]')].map((row) => row.dataset.convRow ?? '')
    const neighbor = neighborAfterRemoval(shownIds, conversation.id)
    conversationUndo.controller.remove({ id: conversation.id, label: CONVERSATION_STATUS.deleted })
    if (restoreFocus) focusAfterRender(neighbor ? `[data-conv-row="${CSS.escape(neighbor)}"]` : '[data-sidebar-new-chat]')
  }

  const undoDeleteConversation = (event: MouseEvent) => {
    const restored = conversationUndo.controller.undo()
    // '되돌리기'가 사라지므로 되살린 대화 줄로 초점을 옮긴다(키보드·휴대폰 서랍일 때만).
    if (restored && (isKeyboardActivation(event) || isMobile)) focusAfterRender(`[data-conv-row="${CSS.escape(restored.id)}"]`)
  }

  const visibleConversations = useMemo(
    () => conversations.filter((conversation) => conversation.id !== hiddenConversationId && !removingIds.has(conversation.id)),
    [conversations, hiddenConversationId, removingIds],
  )
  const groupedConversations = useMemo(() => groupConversations(visibleConversations), [visibleConversations])
  const hasSearchQuery = searchQuery.trim().length > 0
  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    if (!query) return groupedConversations
    return groupedConversations
      .map((group) => ({
        ...group,
        items: group.items.filter((conversation) => (conversation.title || '새 대화').toLowerCase().includes(query)),
      }))
      .filter((group) => group.items.length > 0)
  }, [groupedConversations, searchQuery])

  const onChat = location.pathname === '/' || location.pathname === '/chat'
  // 바닥 '필지 등록' 아래 줄 — 등록한 필지 수(화면을 옮길 때마다 다시 센다)
  const parcelCount = useMemo(() => readFarmStore().farms.reduce((n, farm) => n + farm.lots.length, 0), [location.pathname]) // eslint-disable-line react-hooks/exhaustive-deps

  const toggleSearch = () => {
    if (collapsedToIcons) {
      // 아이콘 줄에서 검색을 누르면 펼친 뒤 검색칸을 연다.
      setOpen(true)
      setSearchOpen(true)
      return
    }
    if (searchOpen) {
      setSearchOpen(false)
      setSearchQuery('')
    } else setSearchOpen(true)
  }

  return (
    <SidebarRoot collapsible="icon" className="orfa-main-sidebar" aria-label="ORFA 좌측 기능 메뉴">
      {/* 머리 — sidebar-07의 팀 전환 칸 자리에 브랜드. 펼침: 누르면 새 채팅(사이드바 '새 채팅'과 같은 동작) + 옆에 닫기 단추.
          접힌 레일: 따로 '열기' 단추를 두지 않고 브랜드를 누르면 사이드바가 열린다(2026-11 형님 지시). */}
      <SidebarHeader className="flex-row items-center gap-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-start">
        <SidebarMenu className="min-w-0 flex-1">
          <SidebarMenuItem>
            {/* 사이드바 단추 기본 규칙 [&_svg]:size-4 가 마크를 16px 로 줄이므로 32px 로 되돌린다(레일에서도 32px — 2026-11 형님 지시) */}
            {collapsedToIcons ? (
              <SidebarMenuButton
                size="lg"
                tooltip="사이드바 열기"
                aria-label="사이드바 열기"
                aria-expanded={false}
                onClick={(event) => {
                  // 브랜드 단추가 링크로 바뀌며 초점이 사라지므로, 키보드로 열었으면 같은 자리의 '사이드바 닫기'로 초점을 옮긴다.
                  const fromKeyboard = event.currentTarget.matches(':focus-visible')
                  setOpen(true)
                  if (fromKeyboard) requestAnimationFrame(() => document.querySelector<HTMLElement>('.orfa-sidebar-toggle')?.focus())
                }}
                className="orfa-sidebar-brand ml-1 justify-center group-data-[collapsible=icon]:size-10! [&_svg]:size-8"
              >
                <span className="flex aspect-square size-8 shrink-0 items-center justify-center" aria-hidden="true">
                  <BrandMark size={32} background="white" />
                </span>
              </SidebarMenuButton>
            ) : (
              <SidebarMenuButton
                size="lg"
                tooltip="ORFA 새 채팅"
                render={<Link to="/chat" aria-label="ORFA 새 채팅" onClick={() => { newConversation(); closeOnMobile() }} />}
                className="orfa-sidebar-brand [&_svg]:size-8"
              >
                <span className="flex aspect-square size-8 shrink-0 items-center justify-center" aria-hidden="true">
                  <BrandMark size={32} background="white" />
                </span>
                <span className="grid flex-1 text-left leading-tight" aria-hidden="true">
                  <span className="orfa-sidebar-wordmark truncate">ORFA</span>
                  <span className="orfa-sidebar-wordmark-sub truncate">유기농업 AI 어시스턴트</span>
                </span>
              </SidebarMenuButton>
            )}
          </SidebarMenuItem>
        </SidebarMenu>
        {/* 사이드바 닫기 — 펼쳤을 때만 브랜드 옆. 휴대폰은 머리의 '메뉴 열기'로 서랍을 연다. */}
        {!isMobile && !collapsedToIcons ? (
          // 모양은 '새 채팅'·'채팅 검색' 줄과 같은 사이드바 메뉴 단추(같은 글자색·마우스 올림 바탕·말풍선). 아이콘은 20px(레일 아이콘과 같게, 2026-11 형님 지시)
          <SidebarMenuButton
            tooltip="사이드바 닫기"
            aria-label="사이드바 닫기"
            onClick={() => setOpen(false)}
            className="orfa-sidebar-toggle size-8 shrink-0 justify-center p-0 [&_svg]:size-5"
          >
            <PanelLeftClose aria-hidden="true" />
          </SidebarMenuButton>
        ) : null}
      </SidebarHeader>

      <SidebarContent className="orfa-sidebar-scroll" aria-label="ORFA 기능 메뉴와 대화 기록">
        {/* 상담 */}
        <SidebarGroup>
          <SidebarGroupLabel>상담</SidebarGroupLabel>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton className={ROW} tooltip="새 채팅" onClick={startNewChat} isActive={onChat && !shownConversationId} data-sidebar-new-chat>
                <SquarePen aria-hidden="true" />
                <span>새 채팅</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton className={ROW} tooltip="채팅 검색" onClick={toggleSearch} aria-pressed={searchOpen}>
                <Search aria-hidden="true" />
                <span>채팅 검색</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {searchOpen && !collapsedToIcons ? (
              <li className="px-0.5 py-1">
                <label className="sr-only" htmlFor="orfa-sidebar-chat-search">채팅 검색</label>
                <SidebarInput
                  id="orfa-sidebar-chat-search"
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Escape') {
                      setSearchOpen(false)
                      setSearchQuery('')
                    }
                  }}
                  placeholder="대화 제목으로 찾기"
                  className="h-9 bg-background text-[1rem]"
                  autoFocus
                />
              </li>
            ) : null}
          </SidebarMenu>
        </SidebarGroup>

        {/* 기능 — 가지 메뉴(접고 펼치는 묶음 넷). 처음엔 '찾아보기'·'다른 사이트'만 접는다. */}
        <SidebarGroup>
          <SidebarGroupLabel>기능</SidebarGroupLabel>
          <nav className="orfa-sidebar-feature-nav" aria-label="ORFA 기능">
            <SidebarMenu>
              {collapsedToIcons
                ? sections.map((section) => {
                    // 아이콘 줄: 묶음 아이콘을 누르면 사이드바를 펼쳐 그 묶음을 보여 준다.
                    const SectionIcon = section.icon
                    return (
                      <SidebarMenuItem key={section.id}>
                        <SidebarMenuButton
                          className={ROW}
                          tooltip={section.label}
                          isActive={section.id === currentSection}
                          onClick={() => {
                            setOpen(true)
                            setSectionOpen(section.id, true)
                          }}
                        >
                          <SectionIcon aria-hidden="true" />
                          <span>{section.label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  })
                : null}
            </SidebarMenu>
            {!collapsedToIcons ? (
              <BranchedMenu
                sections={branchSections}
                open={openSections}
                onToggle={setSectionOpen}
                active={activeHref}
                onSelect={(child) => {
                  navigate(child.href)
                  closeOnMobile()
                }}
                rowHeight={isMobile ? 40 : 36}
              />
            ) : null}
          </nav>
        </SidebarGroup>

        {/* 대화 기록 — sidebar-07의 Projects: 항목 오른쪽 ⋯ 메뉴. 아이콘 줄에서는 숨김. */}
        <section aria-label="대화 기록" className="group-data-[collapsible=icon]:hidden">
          <p role="status" className="sr-only">{historyStatus}</p>
          <UndoStatus
            id="orfa-conversation-undo"
            message={conversationUndo.pending?.label ?? null}
            onUndo={undoDeleteConversation}
            onPause={conversationUndo.controller.pause}
            onResume={conversationUndo.controller.resume}
            className="mx-2 text-[0.9375rem] text-[var(--orfa-text-soft)]"
            pendingClassName="mb-1 px-2 py-1.5"
            buttonClassName="text-[0.9375rem] text-[var(--orfa-ink)] hover:bg-[var(--orfa-tint)]"
          />
          {actionError && !historyError ? (
            <div role="alert" className="mx-2 mb-1 flex items-start gap-2 rounded-md border border-[var(--orfa-danger-line)] bg-[var(--orfa-danger-soft)] px-2.5 py-2">
              <p className="min-w-0 flex-1 text-[0.9375rem] text-[var(--orfa-danger)]">{actionError}</p>
              <button type="button" onClick={clearActionError} aria-label="안내 닫기" className="-my-1 shrink-0 rounded px-1.5 py-1 text-[0.9375rem] text-[var(--orfa-text-soft)] hover:bg-[var(--orfa-tint)]">닫기</button>
            </div>
          ) : null}
          {historyError ? (
            <SidebarGroup role="alert" aria-live="assertive">
              <SidebarGroupLabel>대화 기록</SidebarGroupLabel>
              <div className="px-2 py-2">
                <p className="text-[1rem] text-[var(--orfa-nav-danger)]">대화 기록을 불러오지 못했습니다</p>
                <p className="mt-1 text-[0.9375rem] text-[var(--orfa-faint)]">{historyError}</p>
                <button
                  type="button"
                  onClick={() => void loadConversations()}
                  className="mt-3 rounded-md border border-[var(--orfa-line)] bg-background px-3 py-1.5 text-[1rem] hover:bg-[var(--orfa-tint)]"
                >
                  다시 불러오기
                </button>
              </div>
            </SidebarGroup>
          ) : filteredGroups.length ? (
            filteredGroups.map((group) => (
              <SidebarGroup key={group.label}>
                <SidebarGroupLabel>{group.label}</SidebarGroupLabel>
                <SidebarMenu>
                  {group.items.map((conversation) => {
                    const active = onChat && shownConversationId === conversation.id
                    const editing = editingId === conversation.id
                    const title = conversation.title || '새 대화'
                    return (
                      <SidebarMenuItem key={conversation.id}>
                        {editing ? (
                          <SidebarInput
                            autoFocus
                            value={editDraft}
                            onChange={(event) => setEditDraft(event.target.value)}
                            onKeyDown={(event) => {
                              if (isCommitEnter(event)) void commitRename() // 한글 조합 확정 Enter에서는 저장하지 않음
                              if (event.key === 'Escape') setEditingId(null)
                            }}
                            onBlur={() => void commitRename()}
                            aria-label="대화 이름 변경"
                            className="h-9 bg-background text-[1rem]"
                          />
                        ) : (
                          <>
                            <FullTitleTooltip title={title}>
                              <SidebarMenuButton className={ROW} isActive={active} onClick={() => openConversation(conversation.id)} data-conv-row={conversation.id}>
                                <MessageSquare aria-hidden="true" />
                                <span>{title}</span>
                              </SidebarMenuButton>
                            </FullTitleTooltip>
                            <DropdownMenu>
                              <DropdownMenuTrigger
                                render={(
                                  <SidebarMenuAction
                                    showOnHover
                                    data-conv-menu
                                    data-conv-id={conversation.id}
                                    aria-label={`${title} 대화 메뉴`}
                                    className="top-1/2! size-7! -translate-y-1/2 max-md:opacity-100"
                                  />
                                )}
                              >
                                <MoreHorizontal aria-hidden="true" />
                              </DropdownMenuTrigger>
                              <DropdownMenuContent
                                className="w-44 rounded-lg"
                                side={isMobile ? 'bottom' : 'right'}
                                align={isMobile ? 'end' : 'start'}
                              >
                                <DropdownMenuItem className="gap-2.5 px-2.5 py-2 text-[1rem]" onClick={(event) => void togglePinned(conversation, event)}>
                                  {conversation.pinned ? <PinOff className="text-muted-foreground" /> : <Pin className="text-muted-foreground" />}
                                  {conversation.pinned ? '고정 해제' : '고정'}
                                </DropdownMenuItem>
                                <DropdownMenuItem className="gap-2.5 px-2.5 py-2 text-[1rem]" onClick={() => startRename(conversation)}>
                                  <Pencil className="text-muted-foreground" />
                                  이름 변경
                                </DropdownMenuItem>
                                <DropdownMenuSeparator />
                                <DropdownMenuItem variant="destructive" className="gap-2.5 px-2.5 py-2 text-[1rem]" onClick={(event) => deleteConversation(conversation, event)}>
                                  <Trash2 />
                                  삭제
                                </DropdownMenuItem>
                              </DropdownMenuContent>
                            </DropdownMenu>
                          </>
                        )}
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroup>
            ))
          ) : !historyReady && !hasSearchQuery ? null : (
            <SidebarGroup role="status" aria-live="polite">
              <SidebarGroupLabel>대화 기록</SidebarGroupLabel>
              <p className="px-2 py-1 text-[1rem] text-[var(--orfa-faint)]">{hasSearchQuery ? '검색 결과가 없습니다' : '새 채팅을 시작하면 여기에 기록됩니다'}</p>
            </SidebarGroup>
          )}
        </section>
      </SidebarContent>

      {/* 바닥 — 필지 등록(2026-11 형님 지시). 누르면 등록한 필지 목록(/farm) → 필지 대시보드. 새 필지는 그 목록의 '필지 등록'. */}
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              tooltip="필지 등록"
              className="orfa-sidebar-info transition-none group-data-[collapsible=icon]:ml-1 group-data-[collapsible=icon]:size-10!"
              isActive={location.pathname === '/farm' || location.pathname.startsWith('/farm/')}
              onClick={() => {
                navigate('/farm')
                closeOnMobile()
              }}
            >
              <span className={`flex aspect-square ${RAIL_AVATAR} shrink-0 items-center justify-center rounded-lg border border-sidebar-border bg-background text-[var(--orfa-text-soft)]`} aria-hidden="true">
                <MapPinPlus className="size-4 group-data-[collapsible=icon]:size-5" />
              </span>
              <span className="grid flex-1 text-left leading-tight">
                <span className="truncate text-[1rem] font-medium">필지 등록</span>
                <span className="truncate text-[0.9375rem] text-[var(--orfa-muted)]">{parcelCount ? `등록한 필지 ${parcelCount}곳` : '내 농장에 필지 담기'}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </SidebarRoot>
  )
}

/**
 * 말줄임된 대화 제목의 전체 글 — 마우스를 올리거나 키보드로 초점을 주면(:focus-visible) 말풍선으로(merged #78).
 * title 속성은 키보드·터치로 볼 수 없어 뺐다. 잘리지 않은 제목은 말풍선을 띄우지 않는다(열 때 글 폭을 잰다).
 * 말풍선은 단추 이름과 같은 글이라 화면 읽기 프로그램에는 숨긴다(두 번 읽히지 않게). 터치에서는 '이름 변경' 칸이 전체 제목을 보여 준다.
 */
function FullTitleTooltip({ title, children }: { title: string; children: ReactElement }) {
  return (
    <Tooltip
      onOpenChange={(open, details) => {
        // 단추 안 마지막 글(제목)이 잘렸을 때만 연다
        const label = details.trigger?.querySelector(':scope > span:last-child')
        if (open && !(label && label.scrollWidth > label.clientWidth + 1)) details.cancel()
      }}
    >
      <TooltipTrigger delay={400} render={children} />
      <TooltipContent side="right" align="center" aria-hidden="true" className="break-keep">{title}</TooltipContent>
    </Tooltip>
  )
}
