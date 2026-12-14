// 유기 방제 수단 — 유기농업·재배 기술 문헌에서 뽑아 정리한 '작물 → 병해충 → 방제 수단 → 허용물질 항목' 자료의
// 형식과 찾기·세기(순수 함수). 자료 파일은 public/kg/pest-control.json(화면을 열 때 한 번 받는다).

export type ControlStatus = 'covered' | 'recheck' | 'group' | 'generic' | 'crop_gap' | 'full_gap'
export type ControlFilter = 'all' | 'has' | 'general' | 'none'

/** 출처: [문헌 파일 이름, 쪽] */
export type ControlSource = [string, number]

export type ControlMeasure = {
  /** 수단 이름 */
  m: string
  /** 이 수단을 적은 문헌 수 */
  b?: number
  /** 허용물질 [별표 1] 항목 번호 — 재검수에서 확정한 물질 이름일 때만 */
  p?: number[]
  /** 쓰는 방법에 따라 갈리는 항목 번호(이 가운데 하나) — 식물 이름만 적힌 수단: 추출물이면 21번, 심는 식물이면 43번 */
  q?: number[]
  /** 문헌에 적힌 사용 조건 한 예 */
  u?: string
  s: ControlSource[]
  /** 다른 작물의 수단일 때 그 작물 */
  crop?: string
}

export type ControlPair = {
  crop: string
  pest: string
  kind: '병' | '해충'
  cls: ControlStatus
  /** 이 작물의 병해충으로 나온 문헌 수 */
  books: number
  n: number
  ms: ControlMeasure[]
  /** cls가 group일 때 병해충이 속한 무리 이름 */
  grp?: string
  /** 다른 작물에서 같은 병해충에 권장한 수단이 있다 */
  el?: 1
}

export type ControlData = {
  built: string
  books: number
  /** 허용물질 [별표 1] 항목 번호 → [이름, 사용 가능 조건] */
  permitted: Record<string, [string, string]>
  pairs: ControlPair[]
  elsewhere: Record<string, ControlMeasure[]>
}

export type CropSummary = { crop: string; pairs: number; none: number }

const FILTER_OF: Record<ControlStatus, Exclude<ControlFilter, 'all'>> = {
  covered: 'has',
  recheck: 'has',
  group: 'general',
  generic: 'general',
  crop_gap: 'none',
  full_gap: 'none',
}

export const FILTER_LABELS: Record<ControlFilter, string> = {
  all: '전체',
  has: '수단 있음',
  general: '일반 수단만',
  none: '문헌에 없음',
}

export function filterOf(pair: ControlPair) {
  return FILTER_OF[pair.cls]
}

/** 목록 줄 오른쪽 배지 글자 */
export function statusLabel(pair: ControlPair) {
  const kind = filterOf(pair)
  if (kind === 'has') return `수단 ${pair.ms.length}`
  return FILTER_LABELS[kind]
}

/** 상세 맨 위 한 줄 — 유기 문헌에 무엇이 있고 없는지 */
export function statusSentence(pair: ControlPair) {
  switch (pair.cls) {
    case 'covered':
    case 'recheck':
      return `유기 문헌이 ${pair.crop}의 ${pair.pest}에 권장한 방제 수단 ${pair.ms.length}개`
    case 'group':
      return `${pair.pest} 이름으로 적힌 수단은 없음 · ${pair.crop}의 ${pair.grp ?? '같은 무리'}에 권장한 수단 ${pair.ms.length}개`
    case 'generic':
      return `${pair.pest}만 다룬 수단은 없음 · 여러 병해충을 묶은 권고 ${pair.ms.length}개`
    case 'crop_gap':
      return `유기 문헌에 ${pair.crop} 대상 방제 수단 없음`
    case 'full_gap':
      return '유기 문헌에 이 병해충의 방제 수단 없음'
  }
}

/** 작물별 짝 수(많은 순) */
export function cropSummaries(pairs: ControlPair[]): CropSummary[] {
  const map = new Map<string, CropSummary>()
  for (const pair of pairs) {
    const row = map.get(pair.crop) ?? { crop: pair.crop, pairs: 0, none: 0 }
    row.pairs += 1
    if (filterOf(pair) === 'none') row.none += 1
    map.set(pair.crop, row)
  }
  return [...map.values()].sort((a, b) => b.pairs - a.pairs || a.crop.localeCompare(b.crop, 'ko'))
}

function tokens(query: string) {
  return query.trim().split(/\s+/).filter(Boolean)
}

/** 작물 이름으로 찾기(검색어의 낱말이 모두 작물 이름에 들어 있음) */
export function searchCrops(crops: CropSummary[], query: string) {
  const words = tokens(query)
  return words.length ? crops.filter((row) => words.every((word) => row.crop.includes(word))) : crops
}

/**
 * 짝 찾기 — 고른 작물이 있으면 그 작물 안에서 병해충 이름으로, 없으면 낱말마다 작물 이름이나 병해충 이름에 들어 있는 짝.
 * 자료는 문헌에 많이 나온 순으로 들어 있어 순서를 그대로 둔다.
 */
export function searchPairs(pairs: ControlPair[], query: string, crop: string | null) {
  const words = tokens(query)
  return pairs.filter((pair) => {
    if (crop !== null && pair.crop !== crop) return false
    return words.every((word) => pair.pest.includes(word) || (crop === null && pair.crop.includes(word)))
  })
}

export function countByFilter(pairs: ControlPair[]): Record<ControlFilter, number> {
  const counts: Record<ControlFilter, number> = { all: pairs.length, has: 0, general: 0, none: 0 }
  for (const pair of pairs) counts[filterOf(pair)] += 1
  return counts
}

export type PermittedItem = { no: number; name: string; condition: string }

/** 수단에 붙은 허용물질 항목(번호·이름·사용 가능 조건). 자료에 없는 번호는 건너뛴다. */
export function permittedItems(measure: ControlMeasure, permitted: ControlData['permitted']): PermittedItem[] {
  return (measure.p ?? []).flatMap((no) => {
    const item = permitted[String(no)]
    return item ? [{ no, name: item[0], condition: item[1] }] : []
  })
}

/** 쓰는 방법에 따라 갈리는 항목(이 가운데 하나). 둘 다 자료에 있을 때만 돌려준다. */
export function eitherItems(measure: ControlMeasure, permitted: ControlData['permitted']): PermittedItem[] {
  const items = permittedItems({ ...measure, p: measure.q }, permitted)
  return items.length === (measure.q ?? []).length && items.length > 1 ? items : []
}

/** 갈리는 항목마다 어떤 쓰임일 때 그 항목인지 */
export const EITHER_USE: Record<number, string> = { 21: '우리거나 달여서 뿌리면', 43: '밭에 심어서 쓰면' }

/** 문헌 파일 이름 → 화면에 쓸 책 이름 */
export function bookTitle(file: string) {
  return file.replace(/\.pdf$/i, '').replace(/\s*(웹용|ebook)$/i, '').replace(/_((?:19|20)\d\d)$/, ' ($1)')
}

export function sourceHref([file, page]: ControlSource) {
  return `/api/pdf/${encodeURIComponent(file)}#page=${page}`
}

let cached: Promise<ControlData> | null = null

/** 자료 파일을 한 번만 받는다(실패하면 다음에 다시 받는다). */
export function loadControlData(): Promise<ControlData> {
  if (!cached) {
    cached = fetch('/kg/pest-control.json')
      .then((response) => {
        if (!response.ok) throw new Error(`pest-control data ${response.status}`)
        return response.json() as Promise<ControlData>
      })
      .catch((error: unknown) => {
        cached = null
        throw error
      })
  }
  return cached
}
