import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { TONE_ACCENT, type Tone } from './tone'

type CardProps = HTMLAttributes<HTMLElement> & {
  /** default 흰 바탕 + 선 / muted 옅은 회색 바탕 / plain 테두리 없음 */
  variant?: 'default' | 'muted' | 'plain'
  /** 주의·위험이면 왼쪽에 3px 띠 */
  tone?: Tone
  padded?: boolean
  as?: 'section' | 'article' | 'div'
  children: ReactNode
}

/** 카드 — 한 겹만. 카드 안에서 다시 나눌 때는 선(divide-y)이나 StatGroup을 쓴다. */
export function Card({ variant = 'default', tone = 'neutral', padded = true, as: Tag = 'section', className, children, ...rest }: CardProps) {
  return (
    <Tag
      data-ui="card"
      className={cn(
        'relative overflow-hidden rounded-xl',
        variant === 'default' && 'border border-border bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)]',
        variant === 'muted' && 'bg-muted',
        padded && 'p-5 max-md:p-4',
        TONE_ACCENT[tone] && cn("before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:content-['']", TONE_ACCENT[tone]),
        className,
      )}
      {...rest}
    >
      {children}
    </Tag>
  )
}

/** 카드 안 작은 제목 — h3 */
export function CardTitle({ children, className, aside }: { children: ReactNode; className?: string; aside?: ReactNode }) {
  return (
    <div className={cn('mb-3 flex items-center justify-between gap-3', className)}>
      <h3 className="text-subheading text-foreground">{children}</h3>
      {aside}
    </div>
  )
}
