// 서비스 기준 날짜(한국 시간) — 'YYYY-MM-DD'. 일지 날짜·'이번 달'을 기기 시간대나 UTC가 아니라 한국 날짜로 센다.
// (예전엔 toISOString()으로 UTC 달을 써서 매달 1일 0~9시에 지난달 일지를 셌다.)
// Temporal.Now.plainDateISO('Asia/Seoul')이 목표지만 Safari가 아직 없어 Intl로 같은 값을 만든다.

export const SERVICE_TIME_ZONE = 'Asia/Seoul'

const KST_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: SERVICE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 한국 날짜 'YYYY-MM-DD' */
export function kstTodayIso(now: Date = new Date()): string {
  const parts = Object.fromEntries(KST_DATE.formatToParts(now).map((p) => [p.type, p.value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

/** 한국 기준 이번 달 'YYYY-MM' */
export function kstMonthIso(now: Date = new Date()): string {
  return kstTodayIso(now).slice(0, 7)
}
