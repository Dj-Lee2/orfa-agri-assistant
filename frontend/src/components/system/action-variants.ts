import { cva, type VariantProps } from 'class-variance-authority'

/** ORFA UI 단추 — 세 종류·두 크기만.
 *  primary 검정(화면당 하나) · secondary 테두리 · ghost 글자형 / md 36px(휴대폰 44px) · lg 44px */
export const actionVariants = cva(
  'orfa-press inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-label font-medium outline-none transition-[background-color,color,border-color,scale] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary: 'bg-primary text-primary-foreground hover:bg-primary/85',
        secondary: 'border border-border bg-background text-foreground hover:bg-muted',
        ghost: 'text-foreground hover:bg-muted',
      },
      size: {
        md: 'h-9 px-3 max-md:h-11',
        lg: 'h-11 px-4 text-[0.9375rem]',
      },
    },
    defaultVariants: { variant: 'secondary', size: 'md' },
  },
)

export type ActionVariantProps = VariantProps<typeof actionVariants>
