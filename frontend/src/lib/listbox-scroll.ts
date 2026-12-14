// 콤보 상자·목록 상자에서 ↑↓로 움직인 '현재 칸'(aria-activedescendant)이 스크롤 목록 밖이면
// 그 칸이 보이게 목록만 굴린다. scrollIntoView 는 바깥 화면까지 굴릴 수 있어 쓰지 않는다.
export function scrollOptionIntoList(list: HTMLElement | null, option: HTMLElement | null): void {
  if (!list || !option) return
  const listRect = list.getBoundingClientRect()
  const optionRect = option.getBoundingClientRect()
  if (optionRect.top < listRect.top) {
    list.scrollTop -= listRect.top - optionRect.top
  } else if (optionRect.bottom > listRect.bottom) {
    list.scrollTop += optionRect.bottom - listRect.bottom
  }
}
