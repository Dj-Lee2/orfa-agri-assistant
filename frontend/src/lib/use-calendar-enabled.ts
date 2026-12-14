import { useEffect, useState } from 'react'
import { fetchCalendarCropsCached } from '@/api/dashboard/calendar'

// 작기 캘린더 노출 여부 — 서버 킬스위치(CALENDAR_ENABLED=0 → /api/calendar 404)를
// crops 조회 성공 여부로 판정한다. 세션당 1회 조회(모듈 캐시)라 추가 부하 없음.
// 조회가 끝나기 전에는 '켜짐'으로 본다 — 예전엔 꺼짐으로 시작해 새로고침마다 사이드바의
// '작기 캘린더'가 잠깐 빠졌다가 생기며 아래 메뉴가 들썩였다(2026-11 형님 지적). 꺼짐은 드문 비상 스위치라
// 그때만 조회 뒤 사라지면 된다.

let known: boolean | null = null

export function useCalendarEnabled(): boolean {
  const [enabled, setEnabled] = useState(known !== false)

  useEffect(() => {
    if (known !== null) {
      setEnabled(known)
      return
    }
    let cancelled = false
    void fetchCalendarCropsCached().then((crops) => {
      known = crops !== null
      if (!cancelled) setEnabled(known)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return enabled
}
