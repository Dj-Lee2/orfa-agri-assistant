import { clsx, type ClassValue } from "clsx"
import { extendTailwindMerge } from "tailwind-merge"

// ORFA 글자 단계(text-display…text-label, index.css @theme)를 글자 '크기'로 알려 준다.
// 기본 twMerge는 모르는 text-* 를 글자 색으로 보고 text-danger 같은 색과 겹치면 단계를 지웠다.
const twMerge = extendTailwindMerge({
  extend: { theme: { text: ["display", "title", "heading", "subheading", "body", "label"] } },
})

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}
