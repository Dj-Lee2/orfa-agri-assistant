import type { SourceItem } from '@/lib/chat-sources'

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

function encodePathSegments(value: string) {
  return value
    .split('/')
    .map((segment) => encodeURIComponent(safeDecode(segment)))
    .join('/')
}

const SAFE_SOURCE_PROTOCOLS = new Set(['http:', 'https:'])

/** 서버가 준 출처 주소가 http(s)일 때만 연다 — javascript:·data: 같은 주소는 새 창으로 열지 않는다. */
export function isSafeSourceUrl(url: string) {
  const base = typeof window !== 'undefined' && window.location?.origin ? window.location.origin : 'https://www.orfa.shop'
  try {
    return SAFE_SOURCE_PROTOCOLS.has(new URL(url, base).protocol)
  } catch {
    return false
  }
}

export function getSourceUrl(source?: SourceItem | null) {
  if (!source) return ''

  // 실시간 조회(기상·토양·시세 등)는 답변 안에 값이 이미 있다 — 다른 화면으로 보내지 않는다.
  if (source.kind === 'data') return ''

  const explicitUrl = source.url?.trim()
  if (explicitUrl) {
    if (explicitUrl.startsWith('/api/pdf/')) {
      const [path, hash] = explicitUrl.split('#')
      const filename = path.replace('/api/pdf/', '')
      const fallbackHash = source.page_start ? `page=${source.page_start}` : ''
      return `/api/pdf/${encodePathSegments(filename)}${hash || fallbackHash ? `#${hash || fallbackHash}` : ''}`
    }
    return isSafeSourceUrl(explicitUrl) ? explicitUrl : ''
  }

  if (source.kind === 'note') return ''
  if (!source.filename) return ''

  const pageHash = source.page_start ? `#page=${source.page_start}` : ''
  return `/api/pdf/${encodePathSegments(source.filename)}${pageHash}`
}

export function formatSourcePageRange(source?: SourceItem | null) {
  if (!source || source.kind === 'note' || !source.page_start) return ''

  const endPage = source.page_end && source.page_end !== source.page_start
    ? `-${source.page_end}`
    : ''
  return `${source.page_start}${endPage}쪽`
}

/** 파일 이름 꼴 제목을 사람이 읽는 이름으로 — '(고추)유기재배 매뉴얼_2009.PDF, p.8' → '(고추)유기재배 매뉴얼 2009'.
 *  쪽수는 옆 배지(formatSourcePageRange)가 따로 보여 준다. */
export function cleanSourceTitle(raw: string) {
  return raw
    .replace(/,\s*p\.\s*\d+(?:\s*-\s*\d+)?\s*$/i, '')
    .replace(/\.(pdf|hwpx?|docx?|txt)$/i, '')
    .replace(/_/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** 문헌 발췌에 섞인 PDF 사용자 정의 글자(□로 보이는 U+E000–F8FF)·깨진 글자를 뺀다. */
export function cleanSourceSnippet(raw: string) {
  return raw.replace(/[\uE000-\uF8FF\uFFFD]/g, '').replace(/\s{2,}/g, ' ').trim()
}

export function getSourceDisplayTitle(source?: SourceItem | null) {
  if (!source) return '출처 정보 없음'
  const raw = source.label || source.filename || '출처 자료'
  // 웹 자료·실시간 조회 이름은 그대로, 파일(문헌·문서)만 다듬는다.
  if (source.kind === 'web' || source.kind === 'data') return raw
  return cleanSourceTitle(raw) || raw
}

export function getSourceActionLabel(source?: SourceItem | null) {
  if (!source) return '출처 정보 없음'
  const kindLabel =
    source.kind === 'note' ? '문서 자료'
    : source.kind === 'web' ? '웹 자료'
    : source.kind === 'data' ? '실시간 조회'
    : '문헌 원문'
  const pageLabel = formatSourcePageRange(source)
  const title = getSourceDisplayTitle(source)
  return `${title}${pageLabel ? ` ${pageLabel}` : ''} ${kindLabel} 열기`
}
