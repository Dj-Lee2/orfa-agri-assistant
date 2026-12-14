export type SoilFieldSearchItem = {
  address?: string
  exam_type?: string
  exam_day?: string
  year?: string
  overall_score?: number | null
}

export type SoilFieldDisplayMeta<T extends SoilFieldSearchItem = SoilFieldSearchItem> = {
  soil_field_group_count: number
  soil_field_history_count: number
  soil_field_history_exam_days: string[]
  soil_field_history_items: T[]
}

export type SoilFieldDisplayItem<T extends SoilFieldSearchItem> = T & SoilFieldDisplayMeta<T>

export function normalizeSoilFieldSearchText(value: string) {
  return value
    .trim()
    .replace(/\s+/g, '')
    .toLocaleLowerCase('ko-KR')
}

function compactLotNumber(value: string) {
  return normalizeSoilFieldSearchText(value).replace(/-/g, '')
}

function parseExamDay(value?: string) {
  if (!value) return 0
  const numeric = Number(value.replace(/\D/g, ''))
  return Number.isFinite(numeric) ? numeric : 0
}

function getSoilFieldGroupKey(item: SoilFieldSearchItem, fallbackIndex: number) {
  const addressKey = normalizeSoilFieldSearchText(item.address || '')
  if (!addressKey) return `unknown-${fallbackIndex}`
  const examTypeKey = normalizeSoilFieldSearchText(item.exam_type || '경지')
  return `${addressKey}|${examTypeKey}`
}

function compareText(a?: string, b?: string) {
  return (a || '').localeCompare(b || '', 'ko-KR')
}

export function sortSoilItemsByLatestExam<T extends SoilFieldSearchItem>(items: T[]) {
  return [...items].sort((a, b) => {
    const examDayDiff = parseExamDay(b.exam_day) - parseExamDay(a.exam_day)
    if (examDayDiff !== 0) return examDayDiff

    const yearDiff = parseExamDay(b.year) - parseExamDay(a.year)
    if (yearDiff !== 0) return yearDiff

    const addressDiff = compareText(a.address, b.address)
    if (addressDiff !== 0) return addressDiff

    const typeDiff = compareText(a.exam_type, b.exam_type)
    if (typeDiff !== 0) return typeDiff

    return Number(b.overall_score ?? -1) - Number(a.overall_score ?? -1)
  })
}

export function groupLatestSoilItemsByField<T extends SoilFieldSearchItem>(items: T[]): SoilFieldDisplayItem<T>[] {
  const groups = new Map<string, T[]>()

  sortSoilItemsByLatestExam(items).forEach((item, index) => {
    const key = getSoilFieldGroupKey(item, index)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  })

  return Array.from(groups.values()).map((group) => {
    const [latest, ...history] = group
    const historyExamDays = Array.from(
      new Set(history.map((item) => item.exam_day).filter((value): value is string => Boolean(value))),
    )

    return {
      ...latest,
      soil_field_group_count: group.length,
      soil_field_history_count: history.length,
      soil_field_history_exam_days: historyExamDays,
      soil_field_history_items: history,
    }
  })
}

export function makeSoilFieldLinkQuery(item: SoilFieldSearchItem) {
  const source = item.address || ''
  const lotMatches = source.match(/산\s*\d+(?:-\d+)?|\d+(?:-\d+)?(?:\s*번지)?/g) || []
  const lastLot = lotMatches.length > 0 ? lotMatches[lotMatches.length - 1] : undefined

  if (lastLot) {
    return lastLot
      .replace(/\s*번지$/, '')
      .replace(/^산\s*/, '산 ')
      .replace(/\s+/g, ' ')
      .trim()
  }

  return source || item.exam_type || ''
}

export function makeSoilFieldSearchText(item: SoilFieldSearchItem) {
  const address = item.address || ''
  const fields = [
    address,
    compactLotNumber(address),
    makeSoilFieldLinkQuery(item),
    item.exam_type || '',
    item.exam_day || '',
    item.year || '',
  ]
  return fields.map(normalizeSoilFieldSearchText).join(' ')
}

export function matchesSoilFieldSearch(item: SoilFieldSearchItem, query: string) {
  const normalizedQuery = normalizeSoilFieldSearchText(query)
  if (!normalizedQuery) return true

  const compactQuery = normalizedQuery.replace(/-/g, '')
  const searchText = makeSoilFieldSearchText(item)
  return searchText.includes(normalizedQuery) || searchText.includes(compactQuery)
}

