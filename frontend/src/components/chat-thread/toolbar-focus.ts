/**
 * 답변 도구 막대(role=toolbar)의 탭 멈춤을 하나로 줄인다.
 * 브라우저가 focusgroup을 알면 그걸 쓰고, 모르면 같은 동작(로빙 tabindex)을 직접 단다:
 * Tab으로 한 번 들어와 ←/→(끝에서 되돌아감)·Home/End로 단추 사이를 옮긴다.
 */

type FocusableItem = HTMLElement & { disabled?: boolean };

function toolbarItems(bar: HTMLElement): FocusableItem[] {
  return Array.from(bar.querySelectorAll<FocusableItem>("button")).filter(
    (item) => !item.disabled && item.getAttribute("aria-hidden") !== "true",
  );
}

export function nextToolbarIndex(key: string, current: number, count: number, rtl = false): number | null {
  if (count === 0) return null;
  const forward = rtl ? "ArrowLeft" : "ArrowRight";
  const backward = rtl ? "ArrowRight" : "ArrowLeft";
  if (key === forward) return (current + 1) % count;
  if (key === backward) return (current - 1 + count) % count;
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}

export function installToolbarFocus(bar: HTMLElement): () => void {
  if ("focusGroup" in HTMLElement.prototype) {
    bar.setAttribute("focusgroup", "toolbar wrap");
    return () => bar.removeAttribute("focusgroup");
  }

  const setActive = (active: HTMLElement | undefined) => {
    for (const item of bar.querySelectorAll<HTMLElement>("button")) {
      item.tabIndex = item === active ? 0 : -1;
    }
  };
  const ensureTabStop = () => {
    const items = toolbarItems(bar);
    if (!items.some((item) => item.tabIndex === 0)) setActive(items[0]);
  };

  const onFocusIn = (event: FocusEvent) => {
    const target = event.target as HTMLElement | null;
    if (target && toolbarItems(bar).includes(target as FocusableItem)) setActive(target);
  };
  const onFocusOut = () => ensureTabStop();
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const items = toolbarItems(bar);
    const current = items.indexOf(document.activeElement as FocusableItem);
    if (current < 0) return;
    const rtl = getComputedStyle(bar).direction === "rtl";
    const next = nextToolbarIndex(event.key, current, items.length, rtl);
    if (next === null) return;
    event.preventDefault();
    setActive(items[next]);
    items[next].focus();
  };

  setActive(toolbarItems(bar)[0]);
  bar.addEventListener("focusin", onFocusIn);
  bar.addEventListener("focusout", onFocusOut);
  bar.addEventListener("keydown", onKeyDown);
  return () => {
    bar.removeEventListener("focusin", onFocusIn);
    bar.removeEventListener("focusout", onFocusOut);
    bar.removeEventListener("keydown", onKeyDown);
    for (const item of bar.querySelectorAll<HTMLElement>("button")) item.removeAttribute("tabindex");
  };
}
