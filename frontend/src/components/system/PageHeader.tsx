import { useEffect, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * 화면 머리 — 화면 이름은 글로 보이지 않는다(지금 위치는 사이드바가 표시). h1은 화면 읽기용으로만 둔다.
 * 설명·행동이 있으면 맨 위 한 줄로(제목 크기 글자 없이).
 * 2026-10-03: 기상·토양(제목 없이 바로 내용)에 맞춰 모든 기능 화면의 첫 줄을 통일.
 */
export function PageHeader({ title, description, actions, className }: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  className?: string
}) {
  const visible = Boolean(description || actions)
  // 화면 이름을 글로 쓰지 않으니 탭·북마크·화면 읽기에서는 문서 제목이 화면을 가른다 — '화면 이름 · ORFA'
  useEffect(() => {
    if (typeof title !== 'string') return
    const previous = document.title
    document.title = `${title} · ORFA`
    return () => { document.title = previous }
  }, [title])
  return (
    <header data-ui="page-header" className={cn(visible && 'mb-4 flex flex-wrap items-center justify-between gap-x-4 gap-y-2', className)}>
      <h1 className="sr-only">{title}</h1>
      {description ? <p className="min-w-0 text-label font-normal text-muted-foreground">{description}</p> : null}
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  )
}

/**
 * 화면 틀 — 모든 기능 화면이 같은 스크롤 상자·폭·여백·제목을 쓴다.
 * width: default 1120px / wide 1360px(지도). 오른쪽 내 농장이 붙는 화면(기상·토양)은 FarmRailLayout을 쓴다.
 */
export function PageFrame({ title, description, actions, width = 'default', children, className }: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  width?: 'default' | 'wide'
  children: ReactNode
  className?: string
}) {
  return (
    <div className="h-full overflow-y-auto" data-page-scroll>
      <div data-ui="page" className={cn('orfa-ui', width === 'wide' && 'orfa-ui--wide', className)}>
        <PageHeader title={title} description={description} actions={actions} />
        {children}
      </div>
    </div>
  )
}

/**
 * 도구 줄 — 화면 맨 위 한 곳에서만 고른다.
 * 첫 줄: 왼쪽 보기 전환(SegmentedControl) · 오른쪽 검색칸·선택칸. 둘째 줄(children): 필터 알약·체크.
 * 휴대폰은 위에서 아래로 쌓는다.
 */
export function PageToolbar({ start, end, children, className }: {
  start?: ReactNode
  end?: ReactNode
  children?: ReactNode
  className?: string
}) {
  return (
    <div data-ui="page-toolbar" className={cn('space-y-3', className)}>
      {start || end ? (
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {start ? <div className="flex min-w-0 flex-wrap items-center gap-2">{start}</div> : null}
          {end ? (
            <div className={cn('flex min-w-0 flex-col gap-2 sm:flex-row sm:items-center lg:flex-1 lg:justify-end', start && 'lg:max-w-xl')}>
              {end}
            </div>
          ) : null}
        </div>
      ) : null}
      {children ? <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2">{children}</div> : null}
    </div>
  )
}
