import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/utils'
import { actionVariants, type ActionVariantProps } from './action-variants'

/** 단추 — <button>. 링크 모양이 필요하면 ActionLink. */
export function Action({ variant, size, className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & ActionVariantProps) {
  return <button type={type} className={cn(actionVariants({ variant, size }), className)} {...rest} />
}

/** 단추 모양 링크 — 바깥 주소면 새 창 */
export function ActionLink({ variant, size, className, href, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement> & ActionVariantProps) {
  const external = typeof href === 'string' && /^https?:/.test(href)
  return (
    <a
      href={href}
      className={cn(actionVariants({ variant, size }), className)}
      {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      {...rest}
    />
  )
}
