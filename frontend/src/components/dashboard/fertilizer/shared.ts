import { parseFertilizerAmount } from '../../../lib/fertilizer-calculations'
import type { PreparationRow } from './types'

export function formatPreparationKg(value?: string) {
  return value && value.trim() ? `${value} kg` : '확인 필요'
}

export function isPositivePreparationAmount(value?: string) {
  const parsed = parseFertilizerAmount(value)
  return parsed !== null && parsed > 0
}

export function pickPrimaryCompostPrepRow(rows: PreparationRow[]) {
  return rows.find((row) => row.label === '혼합퇴비' && isPositivePreparationAmount(row.value))
    || rows.find((row) => isPositivePreparationAmount(row.value))
    || rows.find((row) => row.value && row.value.trim())
    || { label: '퇴비', value: undefined }
}
