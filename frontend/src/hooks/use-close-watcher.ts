import { useCallback, useEffect, useImperativeHandle, useRef, useState, type RefObject } from 'react'

/**
 * 안드로이드 뒤로 가기(제스처·단추)로 열린 서랍·창을 닫는다 — 예전엔 뒤로 가기가 브라우저 기록을 넘겨
 * 보던 화면을 떠났다(2026-11 Modern Web Guidance 점검).
 * @base-ui/react DrawerRoot와 같은 방식: 안드로이드에서만, CloseWatcher가 있을 때만(크로뮴 계열).
 * PC에서는 Esc를 base-ui가 이미 처리하므로 건드리지 않는다. 겹쳐 연 창은 나중에 연 감시자가 먼저 닫힌다(CloseWatcher 쌓임 순서).
 */
type CloseWatcherLike = {
  addEventListener: (type: 'close', listener: () => void) => void
  removeEventListener: (type: 'close', listener: () => void) => void
  destroy: () => void
}
type CloseWatcherCtor = new () => CloseWatcherLike

type NavigatorLike = { userAgent?: string; platform?: string; userAgentData?: { platform?: string } }

export function isAndroidNavigator(nav: NavigatorLike | undefined): boolean {
  if (!nav) return false
  const platform = nav.userAgentData?.platform ?? nav.platform ?? ''
  return /android/i.test(platform) || /android/i.test(nav.userAgent ?? '')
}

export function getCloseWatcher(win: (Window & { CloseWatcher?: CloseWatcherCtor }) | undefined): CloseWatcherCtor | null {
  if (!win || !isAndroidNavigator(win.navigator)) return null
  return typeof win.CloseWatcher === 'function' ? win.CloseWatcher : null
}

export function useCloseWatcher(open: boolean, onClose: () => void) {
  const onCloseRef = useRef(onClose)
  useEffect(() => {
    onCloseRef.current = onClose
  })
  useEffect(() => {
    if (!open) return undefined
    const Ctor = getCloseWatcher(typeof window === 'undefined' ? undefined : window)
    if (!Ctor) return undefined
    const watcher = new Ctor()
    const handleClose = () => onCloseRef.current()
    watcher.addEventListener('close', handleClose)
    return () => {
      watcher.removeEventListener('close', handleClose)
      // 없애기는 다음 작업으로 미룬다: Esc(키보드)로 서랍 안 메뉴를 닫으면 base-ui가 keydown에서 메뉴를 닫은 직후
      // 브라우저가 같은 Esc를 '닫기 요청'으로 맨 위 감시자에 보낸다. 메뉴 감시자를 바로 없애면 그 요청이 서랍까지 닫는다.
      window.setTimeout(() => watcher.destroy(), 0)
    }
  }, [open])
}

type PopupActions = { close: () => void; unmount: () => void }

/**
 * base-ui 뿌리(Dialog·Sheet·Menu)용 — 열림 상태를 따라가며 뒤로 가기(CloseWatcher)를 base-ui의 닫기(actions.close)로 잇는다.
 * 열림을 직접 넘기든(open) 안 넘기든 동작한다. 서랍 안에서 연 ⋯ 메뉴도 감시자를 가져, 뒤로 가기는 메뉴만 먼저 닫는다.
 */
export function useBackGestureClose<Details extends { isCanceled: boolean }>({
  open: openProp,
  defaultOpen = false,
  onOpenChange,
  actionsRef,
}: {
  open?: boolean
  defaultOpen?: boolean
  onOpenChange?: (open: boolean, details: Details) => void
  actionsRef?: RefObject<PopupActions | null>
}) {
  const [uncontrolledOpen, setUncontrolledOpen] = useState(defaultOpen)
  const open = openProp ?? uncontrolledOpen
  const innerActionsRef = useRef<PopupActions | null>(null)
  useImperativeHandle(actionsRef, () => ({
    close: () => innerActionsRef.current?.close(),
    unmount: () => innerActionsRef.current?.unmount(),
  }), [])
  useCloseWatcher(open, () => innerActionsRef.current?.close())
  const handleOpenChange = useCallback((next: boolean, details: Details) => {
    onOpenChange?.(next, details)
    if (!details.isCanceled) setUncontrolledOpen(next)
  }, [onOpenChange])
  return { actionsRef: innerActionsRef, onOpenChange: handleOpenChange }
}
