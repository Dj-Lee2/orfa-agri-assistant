import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { beforeEach, test } from 'vitest'

import {
  SPEECH_MAX_INPUT_CHARS,
  enableVoiceConversationFromMic,
  getSpeechPlaybackSnapshot,
  getVoiceConversationEnabled,
  prepareSpeechText,
  setVoiceConversationEnabled,
  subscribeVoiceConversation,
  toggleSpeech,
} from '../src/lib/speech-playback'

// node 환경에는 localStorage가 없으므로 브라우저 동작을 흉내내는 스텁을 쓴다.
function installLocalStorageStub() {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
    clear: () => store.clear(),
  }
  return store
}

beforeEach(() => {
  installLocalStorageStub()
})

// -- 낭독 텍스트 준비 --

test('prepareSpeechText trims whitespace and enforces backend limit', () => {
  assert.equal(prepareSpeechText('  천적을 활용하세요  '), '천적을 활용하세요')
  assert.equal(prepareSpeechText(''), '')
  assert.equal(prepareSpeechText('   \n  '), '')
  const long = '가'.repeat(SPEECH_MAX_INPUT_CHARS + 500)
  assert.equal(prepareSpeechText(long).length, SPEECH_MAX_INPUT_CHARS)
})

// -- 음성 대화 모드 (localStorage 보존) --

test('voice conversation mode defaults to off', () => {
  assert.equal(getVoiceConversationEnabled(), false)
})

test('user toggle persists on and off states', () => {
  setVoiceConversationEnabled(true)
  assert.equal(getVoiceConversationEnabled(), true)
  setVoiceConversationEnabled(false)
  assert.equal(getVoiceConversationEnabled(), false)
})

test('mic question auto-enables voice conversation when never configured', () => {
  assert.equal(enableVoiceConversationFromMic(), true)
  assert.equal(getVoiceConversationEnabled(), true)
})

test('mic auto-enable respects explicit user off', () => {
  // 사용자가 토글로 명시적으로 껐다면(음성 대화 원치 않음) 마이크 질문이 덮어쓰지 않는다.
  setVoiceConversationEnabled(true)
  setVoiceConversationEnabled(false)
  assert.equal(enableVoiceConversationFromMic(), false)
  assert.equal(getVoiceConversationEnabled(), false)
})

test('voice mode subscribers are notified on changes', () => {
  let notified = 0
  const unsubscribe = subscribeVoiceConversation(() => { notified += 1 })
  setVoiceConversationEnabled(true)
  enableVoiceConversationFromMic()
  unsubscribe()
  setVoiceConversationEnabled(false)
  assert.equal(notified, 2)
})

// -- 재생 관리 (Audio 없는 환경에서는 조용히 no-op) --

test('toggleSpeech is a safe no-op without Audio support', async () => {
  await toggleSpeech('msg-1', '고추 진딧물 방제법')
  assert.deepEqual(getSpeechPlaybackSnapshot(), { status: 'idle', messageKey: null })
})

test('manual speech primes the shared audio element before async synthesis', async () => {
  const calls = []
  const originalAudio = globalThis.Audio
  const originalFetch = globalThis.fetch
  const originalCreateObjectURL = URL.createObjectURL
  const originalRevokeObjectURL = URL.revokeObjectURL

  class FakeAudio {
    constructor() {
      this.src = ''
      this.muted = false
      this.preload = ''
      this.onended = null
      this.onerror = null
    }

    play() {
      calls.push(this.src.startsWith('data:audio/wav') ? 'play:silent' : 'play:speech')
      return Promise.resolve()
    }

    pause() {
      calls.push('pause')
    }

    removeAttribute(name) {
      if (name === 'src') this.src = ''
    }
  }

  globalThis.Audio = FakeAudio
  globalThis.fetch = async (url) => {
    calls.push(`fetch:${url}`)
    if (url === '/api/session') return new Response(null, { status: 200 })
    return new Response(new Blob(['fake-mp3'], { type: 'audio/mpeg' }), {
      status: 200,
      headers: { 'Content-Type': 'audio/mpeg' },
    })
  }
  URL.createObjectURL = () => 'blob:orfa-speech-test'
  URL.revokeObjectURL = () => {}

  try {
    await toggleSpeech('msg-manual', '고추 진딧물 방제법')
    assert.ok(calls.includes('play:silent'), `manual playback did not prime audio: ${calls.join(', ')}`)
    assert.ok(calls.includes('play:speech'))
    assert.ok(
      calls.indexOf('play:silent') < calls.indexOf('fetch:/api/session'),
      `audio unlock must happen before async work: ${calls.join(', ')}`,
    )
    // 같은 버튼을 다시 누르면 공유 오디오를 정지하고 idle로 돌아간다.
    await toggleSpeech('msg-manual', '고추 진딧물 방제법')
    assert.deepEqual(getSpeechPlaybackSnapshot(), { status: 'idle', messageKey: null })
  } finally {
    globalThis.Audio = originalAudio
    globalThis.fetch = originalFetch
    URL.createObjectURL = originalCreateObjectURL
    URL.revokeObjectURL = originalRevokeObjectURL
  }
})

// -- UI 와이어링 (소스 계약) --

const assistantMessage = readFileSync(new URL('../src/components/chat-thread/assistant-message.tsx', import.meta.url), 'utf8')
const thread = readFileSync(new URL('../src/components/thread.tsx', import.meta.url), 'utf8')
const chatRuntime = readFileSync(new URL('../src/lib/chat-runtime.ts', import.meta.url), 'utf8')

test('assistant message action bar wires the shared speech manager', () => {
  assert.match(assistantMessage, /from "@\/lib\/speech-playback"/)
  assert.match(assistantMessage, /toggleSpeech\(messageKey, text\)/)
  assert.match(assistantMessage, /<SpeakButton \/>/)
  assert.match(assistantMessage, /답변 읽어주기/)
  // 스트리밍 중 미완성 답변 낭독 차단은 hideWhenRunning 액션바 안에 있어야 성립한다.
  assert.match(assistantMessage, /hideWhenRunning/)
})

test('composer wires voice conversation toggle and mic auto-enable', () => {
  assert.match(thread, /<VoiceConversationToggle \/>/)
  assert.match(thread, /setVoiceConversationEnabled\(next\)/)
  // 마이크 전사 성공 두 경로(서버 STT + 브라우저 인식 폴백) 모두 자동 ON.
  const micEnableCalls = thread.match(/enableVoiceConversationFromMic\(\)/g) ?? []
  assert.ok(micEnableCalls.length >= 2, `mic auto-enable wiring missing: ${micEnableCalls.length}`)
  // 모바일 autoplay 대응: 마이크 시작·종료 탭(제스처)에서 오디오 unlock.
  const unlockCalls = thread.match(/unlockAudioPlayback\(\)/g) ?? []
  assert.ok(unlockCalls.length >= 2, `audio unlock wiring missing: ${unlockCalls.length}`)
})

test('chat runtime auto-speaks the completed answer in voice mode', () => {
  assert.match(chatRuntime, /maybeAutoSpeakAnswer\(/)
  // [DONE] 처리 블록 안(완성 시점)에서 호출해야 스트리밍 중 낭독을 막는다.
  const doneBlock = chatRuntime.slice(chatRuntime.indexOf('data === "[DONE]"'))
  assert.match(doneBlock, /maybeAutoSpeakAnswer\(/)
})
