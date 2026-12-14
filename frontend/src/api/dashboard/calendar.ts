import type { CalendarCropsResponse, CalendarScheduleResponse } from '@/types/calendar'
import { readLastValue, writeLastValue } from '@/lib/last-value'

// 작기 캘린더 API. 서버 킬스위치(CALENDAR_ENABLED=0)면 404 → null 로 수렴하고
// 사이드바 메뉴·챗 딥링크 칩이 함께 숨는다.

let cropsPromise: Promise<CalendarCropsResponse | null> | null = null

async function requestCrops(): Promise<CalendarCropsResponse | null> {
  try {
    const resp = await fetch('/api/calendar/crops')
    if (!resp.ok) return null
    const body = (await resp.json()) as CalendarCropsResponse
    if (!Array.isArray(body.crops) || body.crops.length === 0) return null
    writeLastValue('calendar.crops', body)
    return body
  } catch {
    return null
  }
}

const isCropsResponse = (value: unknown): value is CalendarCropsResponse =>
  Boolean(value && typeof value === 'object' && Array.isArray((value as CalendarCropsResponse).crops) && (value as CalendarCropsResponse).crops.length)

/** 지난번 받은 작물 목록(이 기기) — 받기 전 첫 그림에 쓴다. 새로고침마다 빈 화면·회전 표시 → 작물 칸으로 바뀌던 것을 막는다(2026-11). */
export function peekCalendarCrops(): CalendarCropsResponse | undefined {
  return readLastValue('calendar.crops', isCropsResponse)
}

/** 세션당 1회만 조회 — 사이드바 노출 판단과 페이지 드롭다운이 같은 응답을 쓴다. */
export function fetchCalendarCropsCached(): Promise<CalendarCropsResponse | null> {
  if (!cropsPromise) cropsPromise = requestCrops()
  return cropsPromise
}

export type CalendarScheduleResult =
  | { ok: true; data: CalendarScheduleResponse }
  | { ok: false; status: number | null; message: string }

export async function fetchCalendarSchedule(
  crop: string,
  start: string,
  region?: string,
  normals?: string,
  mode?: 'normal' | 'this_year',
  cultivar?: string,
): Promise<CalendarScheduleResult> {
  try {
    const sp = new URLSearchParams({ crop, start })
    if (region) sp.set('region', region)
    if (normals) sp.set('normals', normals)
    if (mode && mode !== 'normal') sp.set('mode', mode)
    if (cultivar) sp.set('cultivar', cultivar)
    const resp = await fetch(`/api/calendar/schedule?${sp}`)
    if (!resp.ok) {
      let message = '일정을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.'
      try {
        const body = (await resp.json()) as { detail?: string }
        if (typeof body.detail === 'string' && body.detail) message = body.detail
      } catch {
        // 본문이 JSON이 아니면 기본 문구 유지
      }
      return { ok: false, status: resp.status, message }
    }
    return { ok: true, data: (await resp.json()) as CalendarScheduleResponse }
  } catch {
    return {
      ok: false,
      status: null,
      message: '네트워크 오류로 일정을 불러오지 못했습니다. 잠시 후 다시 조회해 주세요.',
    }
  }
}
