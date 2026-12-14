import { Link, useLocation } from 'react-router-dom'
import { EmptyState, PageFrame, actionVariants } from './system'

/** 없는 주소 — 말없이 상담 홈으로 넘기지 않고, 무엇이 없었는지와 돌아갈 곳 하나를 보인다(2026-11 점검) */
export default function NotFoundPage() {
  const { pathname } = useLocation()
  return (
    <PageFrame title="찾는 화면이 없습니다">
      <EmptyState
        className="mt-2"
        title="찾는 화면이 없습니다"
        action={<Link to="/" replace className={actionVariants({ variant: 'primary', size: 'md' })}>상담 홈으로</Link>}
      >
        <span className="break-all">{pathname}</span> 주소에 해당하는 화면이 없습니다. 왼쪽 메뉴에서 화면을 고르세요.
      </EmptyState>
    </PageFrame>
  )
}
