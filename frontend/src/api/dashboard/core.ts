// 공용 응답 타입·fetch 헬퍼 — 도메인 파일들만 import한다(배럴로 재수출하지 않음).
// 기존 단일 dashboard.ts(439줄)를 도메인별로 분리 (2026-07-22 리팩토링 B5).

export type ApiStatus = 'ok' | 'error' | 'cached'

export type ListResponse<T> = {
  status?: ApiStatus
  message?: string
  items: T[]
  total?: number
}

export type DetailResponse<T> = {
  status?: ApiStatus
  message?: string
  item?: T | null
}

export type ItemsResponse<T> = {
  status?: ApiStatus
  message?: string
  items: T[]
}

export const ERROR_LIST_RESPONSE: ListResponse<never> = {
  status: 'error',
  message: '서버 오류가 발생했습니다.',
  items: [],
}

export async function apiFetch<T>(url: string, fallback: T): Promise<T> {
  const resp = await fetch(url)
  if (!resp.ok) {
    console.error(`API error: ${resp.status} ${url}`)
    return fallback
  }
  return (await resp.json()) as T
}
