// 답변 읽어주기(TTS) 재생 관리 — 단일 공유 HTMLAudioElement.
// 여러 메시지에서 동시에 재생 버튼을 눌러도 오디오는 한 번에 하나만 나온다
// (새 재생 시작 시 기존 재생 정지). 모바일 autoplay 정책은 마이크 탭 같은
// 사용자 제스처 시점에 unlockAudioPlayback()으로 미리 풀어 둔다.
import { ensureChatSession } from "@/lib/user-id";

export type SpeechPlaybackStatus = "idle" | "loading" | "playing";

export interface SpeechPlaybackSnapshot {
  status: SpeechPlaybackStatus;
  messageKey: string | null;
}

// 백엔드 MAX_SPEECH_INPUT_CHARS(413 한도)와 짝 — 초과분은 앞부분만 낭독한다.
export const SPEECH_MAX_INPUT_CHARS = 4000;
const SPEECH_ENDPOINT = "/api/audio/speech";

// 음성 대화 모드: 마이크 질문 → 자동 ON, 답변 완료 → 자동 낭독.
// "off"는 사용자가 명시적으로 끈 상태라 마이크 자동 ON이 덮어쓰지 않는다.
const VOICE_CONVERSATION_STORAGE_KEY = "orfa_voice_conversation";

// 8kHz 무음 WAV(4ms) — iOS/안드로이드 autoplay unlock 용 사용자 제스처 재생 소스.
const SILENT_WAV_DATA_URI =
  "data:audio/wav;base64,UklGRmQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YUAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";

let snapshot: SpeechPlaybackSnapshot = { status: "idle", messageKey: null };
const playbackListeners = new Set<() => void>();
const voiceModeListeners = new Set<() => void>();
let audioElement: HTMLAudioElement | null = null;
let objectUrl: string | null = null;
let requestSeq = 0;
let audioUnlocked = false;
let audioUnlockPromise: Promise<boolean> | null = null;

function emitPlayback() {
  playbackListeners.forEach((listener) => listener());
}

function emitVoiceMode() {
  voiceModeListeners.forEach((listener) => listener());
}

function setSnapshot(next: SpeechPlaybackSnapshot) {
  snapshot = next;
  emitPlayback();
}

export function subscribeSpeechPlayback(listener: () => void): () => void {
  playbackListeners.add(listener);
  return () => playbackListeners.delete(listener);
}

export function getSpeechPlaybackSnapshot(): SpeechPlaybackSnapshot {
  return snapshot;
}

function getAudioElement(): HTMLAudioElement | null {
  if (typeof Audio === "undefined") return null;
  if (!audioElement) {
    audioElement = new Audio();
    audioElement.preload = "auto";
    audioElement.onended = () => finishPlayback();
    audioElement.onerror = () => finishPlayback();
  }
  return audioElement;
}

function revokeObjectUrl() {
  if (!objectUrl) return;
  URL.revokeObjectURL(objectUrl);
  objectUrl = null;
}

function finishPlayback() {
  revokeObjectUrl();
  if (snapshot.status !== "idle") setSnapshot({ status: "idle", messageKey: null });
}

/** 낭독용 텍스트 준비 — 공백 정리 후 백엔드 한도(4,000자)에 맞춰 절삭. */
export function prepareSpeechText(text: string): string {
  return (text || "").trim().slice(0, SPEECH_MAX_INPUT_CHARS);
}

/** 재생 중이면 정지하고 로딩 중이면 결과를 폐기한다. */
export function stopSpeech() {
  requestSeq += 1;
  const audio = audioElement;
  if (audio) {
    audio.pause();
    audio.removeAttribute("src");
  }
  finishPlayback();
}

/**
 * 모바일 autoplay 정책 해제 — 반드시 사용자 제스처(탭) 핸들러 안에서 호출.
 * 공유 Audio 엘리먼트로 무음 WAV를 먼저 재생해 두고 그 완료를 기다리면,
 * 네트워크 합성 뒤의 play()도 같은 엘리먼트에서 허용된다.
 */
export function unlockAudioPlayback(): Promise<boolean> {
  if (audioUnlocked) return Promise.resolve(true);
  if (snapshot.status !== "idle") return Promise.resolve(false);
  if (audioUnlockPromise) return audioUnlockPromise;

  const audio = getAudioElement();
  if (!audio) return Promise.resolve(false);

  try {
    audio.muted = true;
    audio.src = SILENT_WAV_DATA_URI;
    const attempt = audio.play();
    if (attempt && typeof attempt.then === "function") {
      audioUnlockPromise = attempt
        .then(() => {
          audio.pause();
          audio.muted = false;
          audioUnlocked = true;
          return true;
        })
        .catch(() => {
          audio.muted = false;
          return false;
        })
        .finally(() => {
          audioUnlockPromise = null;
        });
      return audioUnlockPromise;
    }

    audio.pause();
    audio.muted = false;
    audioUnlocked = true;
    return Promise.resolve(true);
  } catch {
    audio.muted = false;
    return Promise.resolve(false);
  }
}

/** 메시지 하나를 합성해 재생한다. 실패는 조용히 무시(콘솔만). */
export async function playSpeech(messageKey: string, text: string): Promise<void> {
  const audio = getAudioElement();
  if (!audio) return;
  const speechText = prepareSpeechText(text);
  if (!speechText) return;

  const seq = ++requestSeq;
  audio.pause();
  revokeObjectUrl();
  setSnapshot({ status: "loading", messageKey });

  try {
    await ensureChatSession();
    const response = await fetch(SPEECH_ENDPOINT, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: speechText }),
    });
    if (!response.ok) throw new Error(`speech synthesis failed: ${response.status}`);
    const blob = await response.blob();
    if (seq !== requestSeq) return; // 로딩 중 정지/다른 재생으로 대체됨

    objectUrl = URL.createObjectURL(blob);
    audio.muted = false;
    audio.src = objectUrl;
    await audio.play();
    if (seq !== requestSeq) return;
    setSnapshot({ status: "playing", messageKey });
  } catch (error) {
    console.error("답변 읽어주기 실패:", error);
    if (seq === requestSeq) {
      audio.pause();
      finishPlayback();
    }
  }
}

/** 읽어주기 버튼 토글 — 같은 메시지가 재생/로딩 중이면 정지, 아니면 새로 재생. */
export async function toggleSpeech(messageKey: string, text: string): Promise<void> {
  if (snapshot.messageKey === messageKey && snapshot.status !== "idle") {
    stopSpeech();
    return;
  }
  // 버튼 탭의 사용자 제스처가 살아 있을 때 공유 Audio를 먼저 활성화한다.
  // 합성 요청을 기다린 뒤 처음 play()하면 iOS/Safari가 차단할 수 있다.
  await unlockAudioPlayback();
  await playSpeech(messageKey, text);
}

// -- 음성 대화 모드 (localStorage 보존) --

export function subscribeVoiceConversation(listener: () => void): () => void {
  voiceModeListeners.add(listener);
  return () => voiceModeListeners.delete(listener);
}

export function getVoiceConversationEnabled(): boolean {
  try {
    return localStorage.getItem(VOICE_CONVERSATION_STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

/** 토글 UI에서 사용자가 직접 켜고 끌 때 사용 — "off"는 명시적 거부로 기억된다. */
export function setVoiceConversationEnabled(enabled: boolean) {
  try {
    localStorage.setItem(VOICE_CONVERSATION_STORAGE_KEY, enabled ? "on" : "off");
  } catch {
    // localStorage 불가 환경(시크릿 등)에서는 세션 한정 동작만 유지
  }
  if (!enabled) stopSpeech();
  emitVoiceMode();
}

/**
 * 마이크로 질문하면 음성 대화 모드를 자동 ON — "음성으로 물으면 음성으로 답한다".
 * 단, 사용자가 토글로 명시적으로 꺼 둔 상태("off")는 존중해 덮어쓰지 않는다.
 */
export function enableVoiceConversationFromMic(): boolean {
  try {
    if (localStorage.getItem(VOICE_CONVERSATION_STORAGE_KEY) === "off") return false;
    localStorage.setItem(VOICE_CONVERSATION_STORAGE_KEY, "on");
    emitVoiceMode();
    return true;
  } catch {
    return false;
  }
}

/** 답변 스트리밍 완료 시 호출 — 음성 대화 모드가 켜져 있으면 자동 낭독. */
export function maybeAutoSpeakAnswer(messageKey: string, text: string) {
  if (!getVoiceConversationEnabled()) return;
  void playSpeech(messageKey, text);
}
