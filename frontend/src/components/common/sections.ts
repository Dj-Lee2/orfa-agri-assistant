/**
 * 병해충/작물 정보의 sections 파싱 및 미리보기 공통 유틸
 */

export interface Section {
  title: string
  content: string
}

export function parseSections(raw: Section[] | string): Section[] {
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw
  } catch {
    return []
  }
}

export function getPreviewFromSections(sections: Section[] | string, summary: string): string {
  const parsed = parseSections(sections)
  if (Array.isArray(parsed) && parsed.length > 0 && parsed[0].content) {
    return previewText(parsed[0].content)
  }
  return summary || ''
}

/** 목록 미리보기 글 — 원문의 '[ 원산지]'·'▶ 소제목'처럼 줄 전체가 표식인 줄은 빼고, 빈칸을 하나로 */
export function previewText(content: string, max = 150): string {
  const text = content
    .split('\n')
    .filter((line) => !/^\s*\[\s*[^\]]{1,20}\s*\]\s*[:：]?\s*$/.test(line))
    .map((line) => line.replace(/^\s*[\u25b6\u25b7\u2663\u25cf\u25a0]\s*/, ''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim()
  return cutAtWord(text, max)
}

/** max 글자에서 자르되 낱말 가운데(음절 중간 '기생으')가 아니라 앞 빈칸에서 끊고 '…'를 붙인다 */
function cutAtWord(text: string, max: number) {
  if (text.length <= max) return text
  const head = text.slice(0, max)
  const space = head.lastIndexOf(' ')
  return `${(space > max * 0.6 ? head.slice(0, space) : head).replace(/[\s,.·;:]+$/, '')}…`
}
