// 비료 처방 노드 흐름 — 화면의 노드(필지 → 작물·면적 → 처방 성분량 → 퇴비·유기자재 → 복합비료 → 단일 비료 → 준비물)가
// 쓰는 계산을 한곳에 모은 순수 함수. 계산식은 새로 만들지 않는다: fertilizer-calculations·fertilizer-blend-planning의
// 함수를 예전 입력 화면과 같은 순서로 부른다(그래서 같은 입력이면 같은 숫자가 나온다 — tests/fertilizer-flow.test.ts).
import type { FertilizerPrescriptionItem } from '../types/dashboard'
import {
  BLENDED_FERTILIZER_PRESETS,
  calculateBlendedFertilizerPlan,
  getBlendedFertilizerContent,
  getBlendedFertilizerPreset,
  rankBlendedFertilizerPlans,
  type BlendedFertilizerCandidate,
  type BlendedFertilizerPlan,
  type BlendedFertilizerPreset,
  type NutrientAmounts,
  type NutrientKind,
} from './fertilizer-blend-planning'
import {
  ORGANIC_MATERIAL_PRESETS,
  PRODUCT_FERTILIZER_PRESETS,
  calculateNutrientTotal,
  calculateOrganicNutrientCredit,
  calculateProductAmountFromNutrient,
  calculateRemainingNutrient,
  convertAreaToTenAre,
  formatAreaLabel,
  formatFertilizerAmount,
  getOrganicMaterialContent,
  getOrganicMaterialPreset,
  getProductContentPercent,
  parseFertilizerAmount,
  productLabel,
  scalePrescriptionRows,
  type AreaUnit,
  type OrganicMaterialPreset,
} from './fertilizer-calculations'

export type NutrientValues = Record<NutrientKind, number | null>

/** 복합비료를 쓰지 않을 때의 코드 — 부족분을 단일 비료로만 채운다 */
export const BLEND_NONE = 'none'

export type FertilizerFlowSettings = {
  areaValue: string
  areaUnit: AreaUnit
  /** 가축분퇴비 혼합비(%) — 처방 API에 그대로 넘긴다(비료사용처방 V2 기본값 25·14·26·21) */
  animix: { cattl: number; pig: number; chick: number; sawdust: number }
  organicCode: string
  /** 켜져 있으면 투입량 = 흙토람 처방 퇴비량(같은 종류 퇴비가 있을 때). 사용자가 투입량을 고치면 꺼진다 */
  organicFollow: boolean
  organicAmountKg: string
  organicAvailability: number
  organicCustom: NutrientAmounts
  blendCode: string
  blendCustom: NutrientAmounts
  productCodes: Record<NutrientKind, string>
  productCustom: NutrientAmounts
}

export const DEFAULT_FLOW_SETTINGS: FertilizerFlowSettings = {
  areaValue: '10',
  areaUnit: 'are',
  animix: { cattl: 25, pig: 14, chick: 26, sawdust: 21 },
  organicCode: 'mixed-compost',
  organicFollow: true,
  organicAmountKg: '1000',
  organicAvailability: 30,
  organicCustom: { n: 1.2, p: 1.0, k: 1.0 },
  blendCode: 'organic-balanced-421',
  blendCustom: { n: 4, p: 2, k: 1 },
  // ⑥ 기본값은 그대로 둔다 — 지금 있는 '유기질비료 예시'(N 4·P 2·K 1%)를 기본으로 하면 한 성분을 채우려고
  // 10a에 수 톤이 나온다(2026-11 가평 노지 고추 실측: 칼리 21kg에 2,115kg). 유기 단일 자재 성분값이 정해지면 바꾼다.
  productCodes: { n: 'urea', p: 'fused-phosphate', k: 'potassium-sulfate' },
  productCustom: { n: 46, p: 20, k: 50 },
}

/** 유기자재 → 같은 종류의 처방 퇴비량 칸(없으면 null) */
const ORGANIC_TO_COMPOST: Record<string, keyof Pick<FertilizerPrescriptionItem, 'compost_mix' | 'compost_cattl' | 'compost_pig' | 'compost_chick'> | null> = {
  'mixed-compost': 'compost_mix',
  'cattle-compost': 'compost_cattl',
  'pig-compost': 'compost_pig',
  'chicken-compost': 'compost_chick',
  'oil-cake': null,
  custom: null,
}

/** 고른 유기자재와 같은 퇴비의 처방량(입력 면적 기준 kg, 반올림한 글자) — '처방량 넣기' 단추용 */
export function prescribedCompostKg(data: FertilizerPrescriptionItem | null, organicCode: string, areaFactor: number | null) {
  const field = ORGANIC_TO_COMPOST[organicCode]
  if (!data || !field || areaFactor === null) return null
  const perTenAre = parseFertilizerAmount(data[field])
  if (perTenAre === null || perTenAre <= 0) return null
  return String(Math.round(perTenAre * areaFactor))
}

export type FertilizerFlow = {
  areaFactor: number | null
  areaLabel: string
  areaMultiplierLabel: string
  /** 10a 처방(밑거름·웃거름) — 숫자 */
  perTenAre: { pre: NutrientValues; post: NutrientValues } | null
  /** 입력 면적 기준 필요량(밑거름+웃거름) */
  required: NutrientValues
  organic: {
    preset: OrganicMaterialPreset
    content: NutrientAmounts
    /** 실제로 계산에 쓴 투입량(kg) — 처방량을 따르면 처방 퇴비량 */
    amountKg: string
    /** 처방 퇴비량을 따랐는지 */
    fromPrescription: boolean
    credit: NutrientValues
  }
  /** 유기자재를 뺀 부족분 */
  remaining: NutrientValues
  blend: {
    used: boolean
    preset: BlendedFertilizerPreset | null
    name: string
    content: NutrientAmounts | null
    plan: BlendedFertilizerPlan | null
    candidates: BlendedFertilizerCandidate[]
  }
  products: {
    contents: NutrientAmounts
    labels: Record<NutrientKind, string>
    /** 단일 비료로 채울 성분량 — 복합비료를 쓰면 그 뒤에 남은 양, 아니면 유기자재 뒤 부족분 */
    targets: NutrientValues
    rows: { kind: NutrientKind; label: string; value?: string }[]
  }
  compostRows: { label: string; value?: string }[]
}

const KINDS: NutrientKind[] = ['n', 'p', 'k']
const ORGANIC_CODES = ORGANIC_MATERIAL_PRESETS.map((p) => p.code)
const PRODUCT_CODES: Record<NutrientKind, string[]> = {
  n: PRODUCT_FERTILIZER_PRESETS.n.map((p) => p.code),
  p: PRODUCT_FERTILIZER_PRESETS.p.map((p) => p.code),
  k: PRODUCT_FERTILIZER_PRESETS.k.map((p) => p.code),
}

function nutrientValues(fn: (kind: NutrientKind) => number | null): NutrientValues {
  return { n: fn('n'), p: fn('p'), k: fn('k') }
}

export function computeFertilizerFlow(data: FertilizerPrescriptionItem | null, s: FertilizerFlowSettings): FertilizerFlow {
  const areaFactor = convertAreaToTenAre(s.areaValue, s.areaUnit)
  const areaMultiplierLabel = areaFactor === null ? '면적 미입력' : `${formatFertilizerAmount(areaFactor)}배`

  const pre = data ? nutrientValues((k) => parseFertilizerAmount(data[`pre_${k}` as const])) : null
  const post = data ? nutrientValues((k) => parseFertilizerAmount(data[`post_${k}` as const])) : null
  const required = nutrientValues((k) => (data ? calculateNutrientTotal(data[`pre_${k}` as const], data[`post_${k}` as const], areaFactor) : null))

  const organicPreset = getOrganicMaterialPreset(s.organicCode)
  const organicContent = getOrganicMaterialContent(organicPreset, s.organicCode, s.organicCustom.n, s.organicCustom.p, s.organicCustom.k)
  const prescribed = s.organicFollow ? prescribedCompostKg(data, s.organicCode, areaFactor) : null
  const organicAmountKg = prescribed ?? s.organicAmountKg
  const credit = nutrientValues((k) => calculateOrganicNutrientCredit(organicAmountKg, organicContent[k], s.organicAvailability))
  const remaining = nutrientValues((k) => calculateRemainingNutrient(required[k], credit[k]))

  const blendUsed = s.blendCode !== BLEND_NONE
  const blendPreset = blendUsed ? getBlendedFertilizerPreset(s.blendCode) : null
  const blendContent = blendPreset ? getBlendedFertilizerContent(blendPreset, s.blendCode, s.blendCustom.n, s.blendCustom.p, s.blendCustom.k) : null
  const plan = blendContent ? calculateBlendedFertilizerPlan(remaining, blendContent) : null
  const candidates = rankBlendedFertilizerPlans(remaining, s.blendCustom, s.blendCode === 'custom')

  const contents: NutrientAmounts = {
    n: getProductContentPercent('n', s.productCodes.n, s.productCustom.n),
    p: getProductContentPercent('p', s.productCodes.p, s.productCustom.p),
    k: getProductContentPercent('k', s.productCodes.k, s.productCustom.k),
  }
  const labels = {
    n: productLabel('n', s.productCodes.n, contents.n),
    p: productLabel('p', s.productCodes.p, contents.p),
    k: productLabel('k', s.productCodes.k, contents.k),
  }
  const targets: NutrientValues = plan ? { ...plan.remaining } : remaining
  const rows = KINDS.map((kind) => ({ kind, label: labels[kind], value: calculateProductAmountFromNutrient(targets[kind], contents[kind]) }))

  const compostRows = data ? scalePrescriptionRows([
    { label: '우분퇴비', value: data.compost_cattl },
    { label: '돈분퇴비', value: data.compost_pig },
    { label: '계분퇴비', value: data.compost_chick },
    { label: '혼합퇴비', value: data.compost_mix },
  ], areaFactor) : []

  return {
    areaFactor,
    areaLabel: formatAreaLabel(s.areaValue, s.areaUnit),
    areaMultiplierLabel,
    perTenAre: pre && post ? { pre, post } : null,
    required,
    organic: { preset: organicPreset, content: organicContent, amountKg: organicAmountKg, fromPrescription: prescribed !== null, credit },
    remaining,
    blend: {
      used: blendUsed,
      preset: blendPreset,
      name: blendPreset ? blendPreset.name : '복합비료 쓰지 않음',
      content: blendContent,
      plan,
      candidates,
    },
    products: { contents, labels, targets, rows },
    compostRows,
  }
}

export const NUTRIENT_SHORT: Record<NutrientKind, string> = { n: '질소', p: '인산', k: '칼리' }

/** 성분마다 필요량을 무엇이 채우는지 — 유기자재 · 복합비료 · 단일 비료(kg). over = 유기자재·복합비료가 필요량을 넘긴 양 */
export type Coverage = { kind: NutrientKind; required: number; organic: number; blend: number; single: number; over: number }

export function coverage(flow: FertilizerFlow): Coverage[] {
  return KINDS.flatMap((kind) => {
    const required = flow.required[kind]
    if (required === null) return []
    const credit = flow.organic.credit[kind] ?? 0
    const organic = Math.min(credit, required)
    const supplied = flow.blend.plan?.supplied[kind] ?? 0
    const afterOrganic = Math.max(required - organic, 0)
    const blend = Math.min(supplied, afterOrganic)
    const target = flow.products.targets[kind] ?? 0
    const single = flow.products.contents[kind] > 0 ? Math.min(target, Math.max(afterOrganic - blend, 0)) : 0
    const over = Math.max(credit - required, 0) + Math.max(supplied - afterOrganic, 0)
    return [{ kind, required, organic, blend, single, over }]
  })
}

/** 준비할 것 — 노드에서 고른 그대로: 유기자재 → 복합비료 → 단일 비료(0kg은 뺌) */
export type FlowPrepItem = { name: string; kind: '유기자재' | '복합비료' | '단일 비료'; amountKg: number; note: string }

export function prepItems(flow: FertilizerFlow, s: FertilizerFlowSettings): FlowPrepItem[] {
  const items: FlowPrepItem[] = []
  const organicKg = Number(flow.organic.amountKg)
  if (Number.isFinite(organicKg) && organicKg > 0) {
    items.push({ name: flow.organic.preset.name, kind: '유기자재', amountKg: organicKg, note: `당년 이용률 ${s.organicAvailability}%` })
  }
  if (flow.blend.plan && flow.blend.plan.amountKg > 0) {
    items.push({ name: flow.blend.name, kind: '복합비료', amountKg: flow.blend.plan.amountKg, note: '밑거름 1차' })
  }
  for (const row of flow.products.rows) {
    const kg = parseFertilizerAmount(row.value)
    if (kg !== null && kg > 0) items.push({ name: row.label, kind: '단일 비료', amountKg: kg, note: '남은 양 보충' })
  }
  return items
}

// ── 고른 값 기억(이 기기 브라우저) — 다시 열면 같은 필지·작물·설정으로 바로 결과가 나온다

export const FLOW_STORAGE_KEY = 'orfa.fertilizer.flow'

export type FlowRegion = { code: string; label: string }
type FlowCrop = { code: string; name: string }
export type FlowState = {
  version: 1
  region: FlowRegion | null
  /** 필지 열쇠(지번|논·밭) — soil-parcels parcelKey */
  parcel: string | null
  crop: FlowCrop | null
  riceQuality: string
  startDate: string
  settings: FertilizerFlowSettings
}

export const EMPTY_FLOW_STATE: FlowState = {
  version: 1,
  region: null,
  parcel: null,
  crop: null,
  riceQuality: '1',
  startDate: '',
  settings: DEFAULT_FLOW_SETTINGS,
}

const str = (v: unknown, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const num = (v: unknown, fallback: number, min = 0, max = 100) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : fallback)
const nut = (v: unknown, fallback: NutrientAmounts): NutrientAmounts => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  return { n: num(o.n, fallback.n), p: num(o.p, fallback.p), k: num(o.k, fallback.k) }
}
const AREA_CODES: AreaUnit[] = ['are', 'm2', 'pyeong', 'ha']

/** 저장값 정리 — 모르는 값·깨진 값은 기본값으로(화면이 이상한 값으로 열리지 않게) */
export function cleanFlowState(value: unknown): FlowState {
  if (!value || typeof value !== 'object') return EMPTY_FLOW_STATE
  const v = value as Record<string, unknown>
  const r = (v.region && typeof v.region === 'object' ? v.region : {}) as Record<string, unknown>
  const c = (v.crop && typeof v.crop === 'object' ? v.crop : {}) as Record<string, unknown>
  const s = (v.settings && typeof v.settings === 'object' ? v.settings : {}) as Record<string, unknown>
  const d = DEFAULT_FLOW_SETTINGS
  const a = (s.animix && typeof s.animix === 'object' ? s.animix : {}) as Record<string, unknown>
  const pc = (s.productCodes && typeof s.productCodes === 'object' ? s.productCodes : {}) as Record<string, unknown>
  const regionCode = str(r.code, 10)
  const cropCode = str(c.code, 10)
  const areaValue = str(s.areaValue, 12)
  const blendCode = str(s.blendCode, 40)
  const organicCode = str(s.organicCode, 40)
  return {
    version: 1,
    region: /^\d{10}$/.test(regionCode) && str(r.label) ? { code: regionCode, label: str(r.label) } : null,
    parcel: str(v.parcel, 60) || null,
    crop: /^\d{5}$/.test(cropCode) && str(c.name) ? { code: cropCode, name: str(c.name) } : null,
    riceQuality: ['1', '2', '3'].includes(str(v.riceQuality, 2)) ? str(v.riceQuality, 2) : '1',
    startDate: /^\d{4}-\d{2}-\d{2}$/.test(str(v.startDate, 10)) ? str(v.startDate, 10) : '',
    settings: {
      areaValue: areaValue && Number(areaValue) > 0 ? areaValue : d.areaValue,
      areaUnit: AREA_CODES.includes(s.areaUnit as AreaUnit) ? (s.areaUnit as AreaUnit) : d.areaUnit,
      animix: { cattl: num(a.cattl, d.animix.cattl, 0, 99), pig: num(a.pig, d.animix.pig, 0, 99), chick: num(a.chick, d.animix.chick, 0, 99), sawdust: num(a.sawdust, d.animix.sawdust, 0, 99) },
      organicCode: ORGANIC_CODES.includes(organicCode) ? organicCode : d.organicCode,
      organicFollow: typeof s.organicFollow === 'boolean' ? s.organicFollow : d.organicFollow,
      organicAmountKg: /^\d{0,6}(\.\d+)?$/.test(str(s.organicAmountKg, 12)) ? str(s.organicAmountKg, 12) : d.organicAmountKg,
      organicAvailability: num(s.organicAvailability, d.organicAvailability),
      organicCustom: nut(s.organicCustom, d.organicCustom),
      blendCode: blendCode === BLEND_NONE || BLENDED_FERTILIZER_PRESETS.some((p) => p.code === blendCode) ? blendCode : d.blendCode,
      blendCustom: nut(s.blendCustom, d.blendCustom),
      productCodes: {
        n: PRODUCT_CODES.n.includes(str(pc.n, 40)) ? str(pc.n, 40) : d.productCodes.n,
        p: PRODUCT_CODES.p.includes(str(pc.p, 40)) ? str(pc.p, 40) : d.productCodes.p,
        k: PRODUCT_CODES.k.includes(str(pc.k, 40)) ? str(pc.k, 40) : d.productCodes.k,
      },
      productCustom: nut(s.productCustom, d.productCustom),
    },
  }
}

export function readFlowState(): FlowState {
  try {
    return cleanFlowState(JSON.parse(window.localStorage.getItem(FLOW_STORAGE_KEY) || 'null'))
  } catch {
    return EMPTY_FLOW_STATE
  }
}

export function writeFlowState(state: FlowState) {
  try { window.localStorage.setItem(FLOW_STORAGE_KEY, JSON.stringify(state)) } catch { /* 저장 공간을 못 쓰면 다음 방문에 처음부터 */ }
}
