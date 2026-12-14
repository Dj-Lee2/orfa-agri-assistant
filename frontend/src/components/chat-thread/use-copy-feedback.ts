import { useCallback, useEffect, useRef, useState } from "react";

export type CopyStatus = "idle" | "copied" | "failed";

export const COPY_SUCCESS_MESSAGE = "복사했습니다";
export const COPY_FAILURE_MESSAGE = "복사하지 못했습니다";

/**
 * 화면 읽기 프로그램 알림 문구. 같은 결과가 이어지면 끝에 줄바꿈 없는 공백을 붙여
 * 글자가 달라지게 한다 — 같은 글자로 다시 쓰면 role=status가 다시 읽지 않는다.
 */
export function nextCopyAnnouncement(previous: string, ok: boolean): string {
  const base = ok ? COPY_SUCCESS_MESSAGE : COPY_FAILURE_MESSAGE;
  return previous.startsWith(base) ? `${previous}\u00A0` : base;
}

/** 클립보드에 쓰기. 보안 연결이 아니거나 권한이 막히면 false. */
export async function writeClipboardText(text: string, clipboard?: Pick<Clipboard, "writeText"> | null): Promise<boolean> {
  const target = clipboard === undefined
    ? (typeof navigator !== "undefined" ? navigator.clipboard : undefined)
    : clipboard;
  if (!text || !target) return false;
  try {
    await target.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * 복사 단추용 상태: 아이콘(status)과 늘 붙어 있는 role=status 알림 글(message).
 * 알림 글은 2초 뒤 비워서 낡은 '복사했습니다'가 읽기 모드에 남지 않게 한다.
 */
export function useCopyFeedback({ iconDuration = 3000, messageDuration = 2000 } = {}) {
  const [status, setStatus] = useState<CopyStatus>("idle");
  const [message, setMessage] = useState("");
  const iconTimer = useRef<number | undefined>(undefined);
  const messageTimer = useRef<number | undefined>(undefined);

  useEffect(() => () => {
    window.clearTimeout(iconTimer.current);
    window.clearTimeout(messageTimer.current);
  }, []);

  const report = useCallback((ok: boolean) => {
    window.clearTimeout(iconTimer.current);
    window.clearTimeout(messageTimer.current);
    setStatus(ok ? "copied" : "failed");
    setMessage((previous) => nextCopyAnnouncement(previous, ok));
    iconTimer.current = window.setTimeout(() => setStatus("idle"), iconDuration);
    messageTimer.current = window.setTimeout(() => setMessage(""), messageDuration);
  }, [iconDuration, messageDuration]);

  const copy = useCallback(async (text: string) => {
    const ok = await writeClipboardText(text);
    report(ok);
    return ok;
  }, [report]);

  return { status, message, copy };
}
