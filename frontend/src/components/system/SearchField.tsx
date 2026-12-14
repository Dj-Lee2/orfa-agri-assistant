import type { ReactNode } from 'react'
import { Search, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/** 검색칸 — 돋보기 + 지우기 단추. 목록 화면 맨 위에 하나. <search> 랜드마크로 감싸 화면 읽기에서 바로 건너온다. */
export function SearchField({ value, onChange, placeholder, label, className }: {
  value: string
  onChange: (value: string) => void
  placeholder: string
  label: string
  className?: string
}) {
  return (
    <search className={cn('relative block w-full', className)}>
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
      <input
        type="search"
        aria-keyshortcuts="/"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
        className="orfa-control h-10 w-full rounded-lg border border-border bg-background pl-9 pr-9 text-body outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        // 휴대폰은 눌리는 자리만 44px로(::after) — 보이는 단추 크기는 그대로
        <button type="button" onClick={() => onChange('')} aria-label="검색어 지우기" className="absolute right-1.5 top-1/2 grid size-7 -translate-y-1/2 place-items-center rounded-md text-muted-foreground hover:bg-muted max-md:after:absolute max-md:after:-inset-2 max-md:after:content-['']">
          <X className="size-4" aria-hidden="true" />
        </button>
      ) : null}
    </search>
  )
}

/** 필터 알약 묶음 — 하나만 고른다. 고른 것은 주색(남색) — 사이트의 다른 선택 표시와 같다. 휴대폰은 44px. */
export function FilterPills<T extends string>({ value, options, onChange, label, className }: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('flex flex-wrap items-center gap-1', className)}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={value === option.value}
          onClick={() => onChange(option.value)}
          className={cn(
            // 안 고른 알약도 흰 바탕 + 테두리로 단추처럼 보이게(2026-11 — 예전엔 회색 글자만 있어 설명 글처럼 보였다). 고른 것 = 남색 칠.
            'h-9 shrink-0 whitespace-nowrap rounded-full border px-3 text-label transition-[background-color,color,border-color] duration-150 max-md:h-11 max-md:min-w-11',
            value === option.value
              ? 'border-primary bg-primary text-primary-foreground'
              : 'border-[var(--orfa-line-strong)] bg-card text-muted-foreground hover:border-[var(--orfa-placeholder)] hover:text-foreground',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

/** 결과 머리 줄 — 왼쪽 건수, 오른쪽 기준일 같은 보조 정보. */
export function ResultMeta({ count, unit = '건', aside, loading, control }: { count: number; unit?: string; aside?: ReactNode; loading?: boolean; control?: ReactNode }) {
  const countText = <span className={loading ? 'tabular-nums orfa-late-show' : 'tabular-nums'}>{loading ? '불러오는 중…' : `${count.toLocaleString('ko-KR')}${unit}`}</span>
  // control(건수 옆 체크 등)이 있으면 건수만 알림 영역 — 조작 요소를 role=status 안에 두지 않는다
  if (control) {
    return (
      <div className="mb-2 mt-5 flex items-center justify-between gap-3 text-label text-muted-foreground">
        <div className="flex min-w-0 items-center gap-3">
          <span role="status" aria-live="polite">{countText}</span>
          {control}
        </div>
        {aside ? <span className="text-right">{aside}</span> : null}
      </div>
    )
  }
  return (
    <div className="mb-2 mt-5 flex items-baseline justify-between gap-3 text-label text-muted-foreground" role="status" aria-live="polite">
      {countText}
      {aside ? <span className="text-right">{aside}</span> : null}
    </div>
  )
}
