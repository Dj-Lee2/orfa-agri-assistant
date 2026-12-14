export interface StructuredSearch {
  crop: string
  query: string
  wasStructured: boolean
  originalQuery: string
}

const normalize = (value: string) => value.replace(/\s+/g, '').toLowerCase()

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function removeCropFromQuery(query: string, crop: string) {
  const compactQuery = query.trim().replace(/\s+/g, ' ')
  const directPattern = new RegExp(escapeRegExp(crop), 'gi')
  const directRemoved = compactQuery.replace(directPattern, ' ').replace(/\s+/g, ' ').trim()
  if (directRemoved !== compactQuery) return directRemoved

  return compactQuery
    .split(/\s+/)
    .filter((token) => normalize(token) !== normalize(crop))
    .join(' ')
    .trim()
}

export function deriveStructuredSearch(
  query: string,
  crops: string[],
  activeCrop: string,
): StructuredSearch {
  const originalQuery = query.trim().replace(/\s+/g, ' ')

  if (!originalQuery) {
    return { crop: activeCrop, query: '', wasStructured: false, originalQuery }
  }

  if (activeCrop) {
    return { crop: activeCrop, query: originalQuery, wasStructured: false, originalQuery }
  }

  const normalizedQuery = normalize(originalQuery)
  const matchedCrop = crops
    .filter((crop) => crop.trim())
    .sort((a, b) => normalize(b).length - normalize(a).length)
    .find((crop) => normalizedQuery.includes(normalize(crop)))

  if (!matchedCrop) {
    return { crop: '', query: originalQuery, wasStructured: false, originalQuery }
  }

  const remainingQuery = removeCropFromQuery(originalQuery, matchedCrop)

  return {
    crop: matchedCrop,
    query: remainingQuery,
    wasStructured: true,
    originalQuery,
  }
}
