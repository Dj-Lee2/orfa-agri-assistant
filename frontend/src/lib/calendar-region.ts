import type { CalendarBasis, CalendarScheduleResponse } from '@/types/calendar'
import { daysBetween } from './calendar-format'

// [지역 바꿔보기] 반증 패널 계산 (docs/03 §4-3 · BRIEF D4).
// 핵심: "N건 중 M건은 지역을 바꿔도 같습니다"의 M 은 하드코딩이 아니라 두 지역의
// 실제 schedule 응답을 항목별로 비교해 산출한다.

export type RegionCompareRow = {
  type: string
  name: string
  basis: CalendarBasis
  dateA: string
  dateB: string | null
  yearOffsetA: number
  yearOffsetB: number
  // B − A (일). 며칠 늦어지면 +, 빨라지면 −. input(내가 정한 날)·결측이면 null.
  diffDays: number | null
  same: boolean
}

export type RegionCompareResult = {
  rows: RegionCompareRow[]
  total: number
  sameCount: number
  sentence: string
}

/**
 * 두 지역 schedule 응답을 작업 항목(type+name 키)별로 대조한다.
 * - input(▣ 내가 정한 날): 항상 동일 → diff 표시 없음, same=true.
 * - offset(○): 심는 날 오프셋이라 지역 무관 → diff 0, same=true (반증의 핵심).
 * - gdd(●): 적산온도 도달일 → 지역(관측소)에 따라 달라짐 → diff≠0 가능.
 */
export function compareRegionSchedules(
  a: CalendarScheduleResponse,
  b: CalendarScheduleResponse,
): RegionCompareResult {
  const bByKey = new Map(b.schedules.map((s) => [`${s.type}:${s.name}`, s]))
  const rows: RegionCompareRow[] = a.schedules.map((sa) => {
    const sb = bByKey.get(`${sa.type}:${sa.name}`) ?? null
    const isInput = sa.basis === 'input'
    const diffDays = isInput ? null : sb ? daysBetween(sa.date, sb.date) : null
    // input 은 정의상 동일. 그 외에는 실제 차이가 0일 때만 동일.
    const same = isInput ? true : diffDays === 0
    return {
      type: sa.type,
      name: sa.name,
      basis: sa.basis,
      dateA: sa.date,
      dateB: sb ? sb.date : null,
      yearOffsetA: sa.year_offset,
      yearOffsetB: sb ? sb.year_offset : 0,
      diffDays,
      same,
    }
  })
  const total = rows.length
  const sameCount = rows.filter((r) => r.same).length
  const sentence = `${total}건 중 ${sameCount}건은 지역을 바꿔도 같습니다. 심는 날에서 며칠을 더하거나 뺀 값이기 때문입니다.`
  return { rows, total, sameCount, sentence }
}

/** 차이일수 표기: +11일 / −3일 / 0일 / (같은 항목이 없으면) '-'. */
export function formatDiffDays(diffDays: number | null, basis: CalendarBasis): string {
  if (basis === 'input') return '내가 정한 날'
  if (diffDays === null) return '-'
  if (diffDays === 0) return '0일'
  return `${diffDays > 0 ? '+' : '−'}${Math.abs(diffDays)}일`
}
