export const VOICE_RECORDER_TIMESLICE_MS = 1000;
export const VOICE_MAX_RECORDING_MS = 60_000;
export type VoiceInputState = "idle" | "recording" | "transcribing";

type SpeechRecognitionAlternativeLike = { transcript: string };
type SpeechRecognitionResultLike = {
  readonly length: number;
  item(index: number): SpeechRecognitionAlternativeLike;
  [index: number]: SpeechRecognitionAlternativeLike;
};
type SpeechRecognitionResultListLike = {
  readonly length: number;
  item(index: number): SpeechRecognitionResultLike;
  [index: number]: SpeechRecognitionResultLike;
};
type SpeechRecognitionEventLike = Event & {
  readonly resultIndex?: number;
  readonly results: SpeechRecognitionResultListLike;
};
type SpeechRecognitionErrorEventLike = Event & { readonly error?: string };
export type VoiceRecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type VoiceRecognitionConstructor = new () => VoiceRecognitionLike;

export function getSpeechRecognitionConstructor() {
  if (typeof window === "undefined") return null;
  const speechWindow = window as unknown as Record<string, unknown>;
  const constructor = speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition ?? null;
  return constructor as VoiceRecognitionConstructor | null;
}

export function getSupportedRecordingMimeType() {
  if (typeof MediaRecorder === "undefined") return "";
  return [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ].find((mimeType) => MediaRecorder.isTypeSupported(mimeType)) ?? "";
}

export function getAudioFileExtension(mimeType: string) {
  const normalized = mimeType.split(";", 1)[0].toLowerCase();
  if (normalized.includes("mp4")) return "mp4";
  if (normalized.includes("ogg")) return "ogg";
  if (normalized.includes("wav")) return "wav";
  return "webm";
}

export function extractSpeechTranscript(event: SpeechRecognitionEventLike) {
  let transcript = "";
  const startIndex = event.resultIndex ?? 0;
  for (let index = startIndex; index < event.results.length; index += 1) {
    const result = event.results.item(index) ?? event.results[index];
    const firstAlternative = result?.item(0) ?? result?.[0];
    transcript += firstAlternative?.transcript ?? "";
  }
  return transcript.trim();
}

export function getVoiceInputErrorMessage(error: unknown) {
  if (error instanceof DOMException) {
    if (error.name === "NotAllowedError") return "마이크 권한을 허용해 주세요.";
    if (error.name === "NotFoundError") return "사용 가능한 마이크가 없습니다.";
  }
  if (error instanceof Error && error.message) return error.message;
  return "음성 입력을 처리하지 못했습니다.";
}
