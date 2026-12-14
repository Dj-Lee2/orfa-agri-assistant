import { useEffect, useRef, useState } from 'react'
import { Link2 } from 'lucide-react'
import { actionVariants } from '../../system'
import type { CalendarScheduleResponse } from '@/types/calendar'
import {
  buildTodayInfo,
  formatCalendarDate,
  formatDepth,
  parseIsoDate,
} from '@/lib/calendar-format'

// 오늘 카드 — D-day 표기, 진행률 분모 없음 (docs/03 §7-6).
// 다른 화면(챗봇 등)으로 넘기는 단추는 두지 않는다(2026-10 형님 지시: 서비스끼리 억지로 잇지 않기).

export default function CalendarTodayCard({
  data,
  today,
  compact = false,
}: {
  data: CalendarScheduleResponse
  today: string
  compact?: boolean
}) {
  const info = buildTodayInfo(data, today)
  const meta = data.meta

  const todayDate = parseIsoDate(today)
  const todayLabel = compact
    ? `${todayDate.getMonth() + 1}/${todayDate.getDate()}`
    : today

  // 복사 결과는 단추 옆 짧은 글로 보이고(2초 뒤 지움), 늘 있는 role=status 라 화면 읽기 프로그램도 읽는다
  const [copyMessage, setCopyMessage] = useState('')
  const copyTimer = useRef<number | null>(null)
  const lastCopyMessage = useRef('')
  useEffect(() => () => { if (copyTimer.current) window.clearTimeout(copyTimer.current) }, [])
  const report = (ok: boolean) => {
    let message = ok ? '복사했습니다' : '복사하지 못했습니다'
    // 같은 글을 또 넣으면 읽지 않고 건너뛰는 화면 읽기 프로그램이 있어 보이지 않는 띄어쓰기를 붙인다
    if (message === lastCopyMessage.current) message += '\u00A0'
    lastCopyMessage.current = message
    setCopyMessage(message)
    if (copyTimer.current) window.clearTimeout(copyTimer.current)
    copyTimer.current = window.setTimeout(() => setCopyMessage(''), 2000)
  }
  const copyLink = async () => {
    const url = `${window.location.origin}/calendar?crop=${encodeURIComponent(meta.crop_key)}&start=${encodeURIComponent(meta.start_date)}`
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard')
      await navigator.clipboard.writeText(url)
      report(true)
    } catch {
      report(false)
    }
  }

  const sinceLine =
    info.daysSinceStart >= 0
      ? `${meta.start_label} 후 ${info.daysSinceStart}일`
      : `${meta.start_label}까지 D-${-info.daysSinceStart}`

  return (
    <section
      aria-label="오늘 기준 요약"
      className={`flex flex-wrap items-start justify-between gap-x-6 gap-y-3 rounded-xl border border-border bg-card ${compact ? 'p-4' : 'p-5'}`}
    >
      <div className="min-w-0">
      <h2 className="text-subheading text-foreground">
        오늘 {todayLabel} · {sinceLine}
      </h2>
      <div className="mt-1 space-y-0.5 text-body leading-relaxed text-foreground">
        {info.currentStage ? (
          <p>
            지금 : {info.currentStage.name.replace('(유수형성기)', '')} — 논물{' '}
            {formatDepth(info.currentStage.depth_cm)} (
            {formatCalendarDate(info.currentStage.date_end, info.currentStage.year_offset)}까지)
          </p>
        ) : null}
        {info.nextItem ? (
          <p>
            다음 : {formatCalendarDate(info.nextItem.date, info.nextItem.year_offset)}{' '}
            {info.nextItem.name} 시작 (D-{info.nextDday})
          </p>
        ) : (
          <p>남은 작업 예정이 없습니다.</p>
        )}
        <p className="text-subtle">
          마지막 작업 예정 {formatCalendarDate(meta.season_end_date, parseIsoDate(meta.season_end_date).getFullYear() - parseIsoDate(meta.start_date).getFullYear())}
        </p>
      </div>
      </div>
      {!compact ? (
        <div className="flex items-center">
          <button
            type="button"
            onClick={() => void copyLink()}
            className={actionVariants({ variant: 'secondary' })}
          >
            <Link2 className="size-4" strokeWidth={1.8} aria-hidden="true" />
            이 일정 링크 복사
          </button>
          <span role="status" className={copyMessage ? 'ml-2 text-label font-normal text-muted-foreground' : undefined}>{copyMessage}</span>
        </div>
      ) : null}
    </section>
  )
}
