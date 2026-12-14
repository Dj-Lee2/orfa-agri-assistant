import { cn } from '@/lib/utils'

/** 보기 전환 — 같은 자료를 다르게 보거나 입력 방식을 고를 때(탭 2~4개).
 *  고른 칸 = 흰 칸 + 남색 테두리·남색 글자(2026-11 — 예전 바탕색 알약은 판과 1.08:1이라 안 보였다). 거르기 알약(FilterPills)은 남색 칠. */
export function SegmentedControl<T extends string>({ value, options, onChange, label, className }: {
  value: T
  options: { value: T; label: string }[]
  onChange: (value: T) => void
  label: string
  className?: string
}) {
  return (
    <div role="group" aria-label={label} className={cn('inline-flex rounded-lg bg-muted p-0.5', className)}>
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(option.value)}
            className={cn(
              'h-8 rounded-md px-3 text-label max-md:h-11 transition-[background-color,color,box-shadow] duration-150 ease-out',
              active ? 'bg-card text-primary font-semibold shadow-[inset_0_0_0_1.5px_var(--orfa-brand)]' : 'text-muted-foreground hover:text-foreground',
            )}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}
