export type NutrientKind = 'n' | 'p' | 'k'

export type NutrientAmounts = Record<NutrientKind, number>

export type BlendedFertilizerPreset = {
  code: string
  name: string
  nPercent: number
  pPercent: number
  kPercent: number
  note: string
  /** 화학비료(맞춤·일반 복합) — 유기농 화면이라 먼저 권하지 않고, 사용자가 '제품'에서 직접 골랐을 때만 쓴다 */
  chemical?: boolean
}

export type BlendedFertilizerPlan = {
  amountKg: number
  limitingKind: NutrientKind
  supplied: NutrientAmounts
  remaining: NutrientAmounts
  excess: NutrientAmounts
}

export type BlendedFertilizerCandidate = BlendedFertilizerPlan & {
  code: string
  name: string
  note: string
  content: NutrientAmounts
  shortageTotal: number
  excessTotal: number
  fitScore: number
  statusLabel: string
  chemical: boolean
}

export const NUTRIENT_KINDS: NutrientKind[] = ['n', 'p', 'k']

export const BLENDED_FERTILIZER_PRESETS: BlendedFertilizerPreset[] = [
  { code: 'organic-balanced-421', name: '유기질 배합 예시 4-2-1', nPercent: 4, pPercent: 2, kPercent: 1, note: '유기질비료형 예시 · 허용자재 여부 확인' },
  { code: 'low-phosphorus-614', name: '저인산 배합 예시 6-1-4', nPercent: 6, pPercent: 1, kPercent: 4, note: '인산 축적 토양 보조 검토용' },
  { code: 'custom-blend-1688', name: '맞춤비료 예시 16-8-8', nPercent: 16, pPercent: 8, kPercent: 8, note: '맞춤비료 성분표 입력 예시', chemical: true },
  { code: 'compound-211717', name: '복합비료 예시 21-17-17', nPercent: 21, pPercent: 17, kPercent: 17, note: '일반 복합비료 예시 · 유기농 허용자재 여부 확인', chemical: true },
  { code: 'custom', name: '사용자 성분함량', nPercent: 4, pPercent: 2, kPercent: 1, note: '제품 성분표 기준 직접 입력' },
]

export function normalizeNutrientTargets(targets: Record<NutrientKind, number | null>): NutrientAmounts {
  return NUTRIENT_KINDS.reduce((acc, kind) => {
    const value = targets[kind]
    acc[kind] = value !== null && Number.isFinite(value) && value > 0 ? value : 0
    return acc
  }, { n: 0, p: 0, k: 0 } as NutrientAmounts)
}

export function getBlendedFertilizerPreset(code: string) {
  return BLENDED_FERTILIZER_PRESETS.find((preset) => preset.code === code) || BLENDED_FERTILIZER_PRESETS[0]
}

export function getBlendedFertilizerContent(
  preset: BlendedFertilizerPreset,
  code: string,
  customN: number,
  customP: number,
  customK: number,
): NutrientAmounts {
  if (code !== 'custom') return { n: preset.nPercent, p: preset.pPercent, k: preset.kPercent }
  return { n: customN, p: customP, k: customK }
}

export function calculateBlendedFertilizerPlan(
  targets: Record<NutrientKind, number | null>,
  content: NutrientAmounts,
): BlendedFertilizerPlan | null {
  const normalizedTargets = normalizeNutrientTargets(targets)
  const hasTarget = NUTRIENT_KINDS.some((kind) => normalizedTargets[kind] > 0)
  const hasContent = NUTRIENT_KINDS.some((kind) => content[kind] > 0)
  if (!hasTarget || !hasContent) return null

  const limitingCandidates = NUTRIENT_KINDS
    .filter((kind) => content[kind] > 0)
    .map((kind) => ({ kind, amountKg: normalizedTargets[kind] <= 0 ? 0 : (normalizedTargets[kind] * 100) / content[kind] }))

  const limiting = limitingCandidates.reduce((best, candidate) => candidate.amountKg < best.amountKg ? candidate : best)
  const supplied = NUTRIENT_KINDS.reduce((acc, kind) => {
    acc[kind] = (limiting.amountKg * content[kind]) / 100
    return acc
  }, { n: 0, p: 0, k: 0 } as NutrientAmounts)
  const remaining = NUTRIENT_KINDS.reduce((acc, kind) => {
    acc[kind] = Math.max(normalizedTargets[kind] - supplied[kind], 0)
    return acc
  }, { n: 0, p: 0, k: 0 } as NutrientAmounts)
  const excess = NUTRIENT_KINDS.reduce((acc, kind) => {
    acc[kind] = Math.max(supplied[kind] - normalizedTargets[kind], 0)
    return acc
  }, { n: 0, p: 0, k: 0 } as NutrientAmounts)

  return { amountKg: limiting.amountKg, limitingKind: limiting.kind, supplied, remaining, excess }
}

export function sumNutrientAmounts(amounts: NutrientAmounts) {
  return NUTRIENT_KINDS.reduce((sum, kind) => sum + Math.max(amounts[kind], 0), 0)
}

export function getBlendCandidateStatus(amountKg: number, shortageRatio: number, excessRatio: number) {
  if (amountKg <= 0) return '투입 보류 후보'
  if (excessRatio > 0.15) return '초과 주의'
  if (shortageRatio > 0.35) return '보완 많이 필요'
  if (shortageRatio > 0.12) return '보완 필요'
  return '균형 양호'
}

export function rankBlendedFertilizerPlans(
  targets: Record<NutrientKind, number | null>,
  customContent: NutrientAmounts,
  includeCustom = false,
): BlendedFertilizerCandidate[] {
  const normalizedTargets = normalizeNutrientTargets(targets)
  const targetTotal = sumNutrientAmounts(normalizedTargets)
  if (targetTotal <= 0) return []

  return BLENDED_FERTILIZER_PRESETS
    .filter((preset) => includeCustom || preset.code !== 'custom')
    .map((preset) => {
      const content = preset.code === 'custom'
        ? customContent
        : { n: preset.nPercent, p: preset.pPercent, k: preset.kPercent }
      const plan = calculateBlendedFertilizerPlan(targets, content)
      if (!plan) return null

      const shortageTotal = sumNutrientAmounts(plan.remaining)
      const excessTotal = sumNutrientAmounts(plan.excess)
      const shortageRatio = shortageTotal / targetTotal
      const excessRatio = excessTotal / targetTotal
      const fitScore = Math.max(0, Math.round(100 - (shortageRatio * 70) - (excessRatio * 120) - (plan.amountKg <= 0 ? 30 : 0)))
      const statusLabel = getBlendCandidateStatus(plan.amountKg, shortageRatio, excessRatio)

      return {
        ...plan,
        code: preset.code,
        name: preset.name,
        note: preset.note,
        content,
        shortageTotal,
        excessTotal,
        fitScore,
        statusLabel,
        chemical: Boolean(preset.chemical),
      }
    })
    .filter((candidate): candidate is BlendedFertilizerCandidate => candidate !== null)
    .sort((a, b) => b.fitScore - a.fitScore || a.excessTotal - b.excessTotal || a.shortageTotal - b.shortageTotal)
}

/** ⑤에 먼저 보이는 후보 — 화학비료가 아닌 것만 잘 맞는 순으로 limit개. 지금 고른 제품이 그 밖(순위 밖·화학비료)이면 한 줄 더 붙인다.
 *  rank는 보이는 후보 안의 순위이고, 화학비료는 순위를 매기지 않는다(0). */
export function shownBlendCandidates<T extends { code: string; chemical: boolean }>(candidates: T[], current: string, limit = 3): (T & { rank: number })[] {
  const ranked = candidates.filter((candidate) => !candidate.chemical).map((candidate, index) => ({ ...candidate, rank: index + 1 }))
  const top = ranked.slice(0, limit)
  if (top.some((candidate) => candidate.code === current)) return top
  const chosen = candidates.find((candidate) => candidate.code === current)
  if (!chosen) return top
  return [...top, ranked.find((candidate) => candidate.code === current) ?? { ...chosen, rank: 0 }]
}
