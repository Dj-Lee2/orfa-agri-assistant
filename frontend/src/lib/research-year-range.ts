// 논문 상세 검색의 시작·종료 연도 검사 — 칸마다 따로 알려 준다(틀린 칸만 빨갛게).
// 화면은 칸을 떠나거나(blur) 검색을 누른 뒤에만 보여 준다 — 타자 도중 '2'에서 바로 틀렸다고 하지 않게.

export const YEAR_MIN = 1900
export const YEAR_MAX = 2100

export function yearValue(value: string): number | null {
  const parsed = Number(value)
  if (!value.trim() || !Number.isInteger(parsed)) return null
  if (parsed < YEAR_MIN || parsed > YEAR_MAX) return null
  return parsed
}

export type YearRangeErrors = { from: string | null; to: string | null; reversed: boolean }

/** 칸별 오류 문구(없으면 null). 범위가 뒤집히면 종료 연도 칸에 붙인다. */
export function yearRangeErrors(yearFrom: string, yearTo: string): YearRangeErrors {
  const from = yearValue(yearFrom)
  const to = yearValue(yearTo)
  const fromError = yearFrom.trim() && from === null ? `시작 연도는 ${YEAR_MIN}~${YEAR_MAX} 사이 네 자리로 입력해 주세요.` : null
  const reversed = from !== null && to !== null && from > to
  const toError = yearTo.trim() && to === null
    ? `종료 연도는 ${YEAR_MIN}~${YEAR_MAX} 사이 네 자리로 입력해 주세요.`
    : reversed ? '종료 연도는 시작 연도와 같거나 늦게 입력해 주세요.' : null
  return { from: fromError, to: toError, reversed }
}
