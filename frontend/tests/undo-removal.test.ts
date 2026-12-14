import { readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createUndoableRemoval, UNDO_DELAY_MS, type CommitReason, type PendingRemoval } from '../src/lib/undo-removal'
import { scrollFadeStyle } from '../src/lib/scroll-fade'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

describe('지우기 5초 되돌리기(#37)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetModules()
  })

  const setup = () => {
    const commits: [PendingRemoval, CommitReason][] = []
    const changes: (PendingRemoval | null)[] = []
    const undo = createUndoableRemoval({ commit: (item, reason) => commits.push([item, reason]), onChange: (p) => changes.push(p) })
    return { undo, commits, changes }
  }

  test('지우면 바로 숨기고(pending) 5초가 지나야 실제로 지운다', () => {
    const { undo, commits } = setup()
    undo.remove({ id: 'a', label: '일지를 지웠습니다' })
    expect(undo.pending).toEqual({ id: 'a', label: '일지를 지웠습니다' })
    vi.advanceTimersByTime(UNDO_DELAY_MS - 1)
    expect(commits).toEqual([])
    vi.advanceTimersByTime(1)
    expect(commits).toEqual([[{ id: 'a', label: '일지를 지웠습니다' }, 'timer']])
    expect(undo.pending).toBeNull()
    expect(UNDO_DELAY_MS).toBe(5000)
  })

  test('되돌리면 아무것도 지우지 않고 다시 보인다', () => {
    const { undo, commits, changes } = setup()
    undo.remove({ id: 'a', label: 'x' })
    expect(undo.undo()).toEqual({ id: 'a', label: 'x' })
    vi.advanceTimersByTime(UNDO_DELAY_MS * 3)
    expect(commits).toEqual([])
    expect(changes).toEqual([{ id: 'a', label: 'x' }, null])
    expect(undo.undo()).toBeNull()
  })

  test('다른 것을 또 지우면 앞의 것을 먼저 지운다(되돌리기 줄은 하나)', () => {
    const { undo, commits } = setup()
    undo.remove({ id: 'a', label: 'x' })
    vi.advanceTimersByTime(3000)
    undo.remove({ id: 'b', label: 'x' })
    expect(commits.map(([item, reason]) => `${item.id}:${reason}`)).toEqual(['a:replaced'])
    expect(undo.pending?.id).toBe('b')
    // b는 새로 5초
    vi.advanceTimersByTime(UNDO_DELAY_MS - 1)
    expect(commits).toHaveLength(1)
    vi.advanceTimersByTime(1)
    expect(commits.map(([item, reason]) => `${item.id}:${reason}`)).toEqual(['a:replaced', 'b:timer'])
  })

  test("'되돌리기'에 초점이 있는 동안은 멈추고, 떠나면 다시 5초", () => {
    const { undo, commits } = setup()
    undo.remove({ id: 'a', label: 'x' })
    vi.advanceTimersByTime(4000)
    undo.pause()
    vi.advanceTimersByTime(60_000)
    expect(commits).toEqual([])
    undo.resume()
    vi.advanceTimersByTime(UNDO_DELAY_MS)
    expect(commits.map(([, reason]) => reason)).toEqual(['timer'])
  })

  test('탭을 닫을 때(pagehide)·화면이 사라질 때는 바로 지운다', () => {
    const { undo, commits } = setup()
    undo.remove({ id: 'a', label: 'x' })
    undo.flush('pagehide')
    expect(commits.map(([item, reason]) => `${item.id}:${reason}`)).toEqual(['a:pagehide'])
    undo.flush('unmount')
    expect(commits).toHaveLength(1)
    vi.advanceTimersByTime(UNDO_DELAY_MS)
    expect(commits).toHaveLength(1)
  })

  test('대화: 5초 안에는 서버 DELETE를 보내지 않고, 지나면 한 번 보낸다. 되돌리면 0번. pagehide는 keepalive', async () => {
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      void init
      if (input === '/api/conversations') return new Response(JSON.stringify({ conversations: [] }), { status: 200 })
      return new Response('', { status: 200 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const { useChatStore } = await import('../src/stores/chatStore')
    const deletes = () => fetchMock.mock.calls.filter(([, init]) => init?.method === 'DELETE')
    const undo = createUndoableRemoval({
      commit: (item, reason) => { void useChatStore.getState().removeConversation(item.id, { keepalive: reason === 'pagehide' }) },
    })

    undo.remove({ id: 'c1', label: '대화를 지웠습니다' })
    await vi.advanceTimersByTimeAsync(UNDO_DELAY_MS - 1)
    expect(deletes()).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1)
    expect(deletes()).toHaveLength(1)
    expect(deletes()[0][0]).toBe('/api/conversations/c1')
    expect(deletes()[0][1]?.keepalive).toBe(false)

    undo.remove({ id: 'c2', label: '대화를 지웠습니다' })
    undo.undo()
    await vi.advanceTimersByTimeAsync(UNDO_DELAY_MS * 2)
    expect(deletes()).toHaveLength(1)

    undo.remove({ id: 'c3', label: '대화를 지웠습니다' })
    undo.flush('pagehide')
    await vi.advanceTimersByTimeAsync(0)
    expect(deletes()).toHaveLength(2)
    expect(deletes()[1][0]).toBe('/api/conversations/c3')
    expect(deletes()[1][1]?.keepalive).toBe(true)
  })

  test('세 화면이 같은 되돌리기를 쓴다 — 확인 창 없음, 지우는 단추는 바로 지우지 않음', () => {
    const sidebar = read('src/components/layout/Sidebar.tsx')
    expect(sidebar).toMatch(/useUndoableRemoval\(/)
    expect(sidebar).toMatch(/conversationUndo\.controller\.remove\(\{ id: conversation\.id, label: CONVERSATION_STATUS\.deleted \}\)/)
    expect(sidebar).toMatch(/keepalive: reason === 'pagehide'/)
    expect(sidebar).toMatch(/<UndoStatus\s+id="orfa-conversation-undo"/)
    // round 1 초점 이동(이웃 대화 줄)은 그대로
    expect(sidebar).toMatch(/focusAfterRender\(neighbor \? `\[data-conv-row=/)

    const diary = read('src/components/dashboard/FarmDiaryPage.tsx')
    expect(diary).toMatch(/diaryUndo\.controller\.remove\(\{ id: recordId, label: '일지를 지웠습니다' \}\)/)
    expect(diary).toMatch(/<UndoStatus\s+id="diary-undo"/)

    const fert = read('src/components/dashboard/fertilizer/FertilizerFlow.tsx')
    expect(fert).toMatch(/savedUndo\.controller\.remove\(\{ id: record\.id, label: '저장한 처방을 지웠습니다' \}\)/)
    expect(fert).not.toMatch(/onClick=\{\(\) => \{ try \{ onChange\(removeFertilizerShareRecord/)

    for (const src of [sidebar, diary, fert]) expect(src).not.toMatch(/window\.confirm|confirm\(/)
    const status = read('src/components/common/UndoStatus.tsx')
    expect(status).toMatch(/<p role="status"/)
    expect(status).toContain('되돌리기')
    expect(status).toMatch(/onFocus=\{onPause\}/)
  })
})

describe('가로로 밀리는 줄의 끝 흐림(#77)', () => {
  test('넘치지 않으면 마스크 없음, 더 밀 수 있는 쪽만 투명', () => {
    expect(scrollFadeStyle(false, false)).toBeUndefined()
    expect(scrollFadeStyle(false, true)?.maskImage).toBe('linear-gradient(to right, #000, #000 2rem, #000 calc(100% - 2rem), transparent)')
    expect(scrollFadeStyle(true, false)?.maskImage).toBe('linear-gradient(to right, transparent, #000 2rem, #000 calc(100% - 2rem), #000)')
    expect(scrollFadeStyle(true, true)?.WebkitMaskImage).toMatch(/^linear-gradient\(to right, transparent,.*transparent\)$/)
  })

  test('기상 날짜 줄·자재 필터 줄·작물 알약 줄이 쓴다', () => {
    for (const file of ['src/components/dashboard/weather/WeatherParts.tsx', 'src/components/dashboard/MaterialsPage.tsx', 'src/components/common/EntitySearch.tsx']) {
      const src = read(file)
      expect(src).toMatch(/useHorizontalScrollEdges<HTMLDivElement>\(\)/)
      expect(src).toMatch(/style=\{scrollFadeStyle\(canScrollLeft, canScrollRight\)\}/)
      expect(src).toContain('scroll-px-8')
    }
  })
})

describe('작은 화면 고침', () => {
  test('접기 화살표는 글 바로 옆(#71)', () => {
    const disclosure = read('src/components/system/Disclosure.tsx')
    expect(disclosure).not.toContain('justify-between')
    expect(disclosure).toMatch(/<summary className="flex [^"]*items-center gap-\[0\.5ch\]/)
    expect(read('src/components/dashboard/FarmDiaryPage.tsx')).toMatch(/<summary className="flex cursor-pointer list-none items-center gap-\[0\.5ch\]/)
  })

  test('사이트 안내에 음성 입력 한 줄(#17)', () => {
    expect(read('src/components/layout/InfoDialog.tsx')).toContain('음성 입력은 글자로 바꾸기 위해 외부 AI(OpenAI)로 보내며, ORFA는 녹음을 저장하지 않습니다.')
    // 서버는 녹음을 파일·DB에 쓰지 않고 OpenAI 전사로만 넘긴다 — 문장을 바꾸기 전에 이 전제를 다시 확인할 것
    const chat = readFileSync(new URL('../../backend/routers/chat.py', import.meta.url), 'utf8')
    const body = chat.slice(chat.indexOf('async def transcribe_audio'), chat.indexOf('class SpeechRequest'))
    expect(body).toContain('client.audio.transcriptions.create(')
    expect(body).not.toMatch(/open\(|write_bytes|\.write\(|insert|supabase|storage/i)
  })

  test('준비물·상품 이름은 자르지 않고 줄바꿈, 대화 제목·주소는 말줄임 + 말풍선(#78)', () => {
    const fert = read('src/components/dashboard/fertilizer/FertilizerFlow.tsx')
    expect(fert).not.toMatch(/truncate[^"]*">\{item\.name\.replace/)
    expect(fert).not.toMatch(/truncate[^"]*">\{row\.label/)
    expect(fert.match(/break-keep break-words[^"]*">\{(item\.name|row\.label)/g)).toHaveLength(3)
    expect(fert).not.toMatch(/title=\{region\.label\}/)
    expect(fert).toMatch(/<p tabIndex=\{0\} className="min-w-0 flex-1 truncate/)
    const sidebar = read('src/components/layout/Sidebar.tsx')
    expect(sidebar).not.toMatch(/<SidebarMenuButton[^>]*title=\{title\}/)
    expect(sidebar).toMatch(/<FullTitleTooltip title=\{title\}>/)
    expect(sidebar).toMatch(/details\.cancel\(\)/)
  })
})
