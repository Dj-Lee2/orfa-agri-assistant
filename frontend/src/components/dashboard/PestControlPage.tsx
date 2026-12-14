import { useEffect, useState } from 'react'
import { useMeasuredWidth } from '@/lib/use-measured-width'
import { loadControlData, type ControlData } from '../../lib/pest-control'
import { ErrorState, LoadingState, PageFrame, SourceNote } from '../system'
import { ListView } from './pest-control/ListView'
import { ThreePaneView } from './pest-control/ThreePaneView'

// 유기 방제 수단 — 유기농업 문헌이 작물의 병해충마다 권장한 방제 수단과 허용물질 항목·출처를 보여 준다.
// 본문이 넓으면 세 칸(작물 | 병해충 | 상세), 좁으면 목록 → 줄을 누르면 상세 창.
// 주소에 ?crop=고추&pest=탄저병을 붙이면 그 짝으로 연다.

const THREE_FROM = 900

type State = { status: 'loading' } | { status: 'ok'; data: ControlData } | { status: 'error' }

function initialParam(name: string) {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get(name)?.trim() ?? ''
}

export default function PestControlPage() {
  const [state, setState] = useState<State>({ status: 'loading' })
  // 잰 폭이 아직 없으면(0) 불러오는 중으로 둔다 — 좁은 화면에 세 칸이 잠깐 그려지지 않게
  const [bodyRef, bodyWidth] = useMeasuredWidth<HTMLDivElement>(0)

  useEffect(() => {
    let alive = true
    loadControlData()
      .then((data) => { if (alive) setState({ status: 'ok', data }) })
      .catch(() => { if (alive) setState({ status: 'error' }) })
    return () => { alive = false }
  }, [])

  return (
    <PageFrame title="유기 방제 수단">
      <div ref={bodyRef} className="[contain:inline-size]">
        {state.status === 'error' ? (
          <ErrorState title="방제 수단 자료를 불러오지 못했습니다">잠시 뒤 새로고침해 주세요.</ErrorState>
        ) : state.status === 'loading' || bodyWidth === 0 ? (
          <LoadingState label="방제 수단 자료를 불러오는 중" lines={6} />
        ) : bodyWidth >= THREE_FROM ? (
          <ThreePaneView data={state.data} initialCrop={initialParam('crop')} initialPest={initialParam('pest')} />
        ) : (
          <ListView data={state.data} initialCrop={initialParam('crop')} />
        )}
      </div>

      <SourceNote
        detailsLabel="허용물질 항목을 붙인 기준"
        details={(
          <p>
            허용물질 항목은 「친환경농어업법 시행규칙」 [별표 1]의 병해충 관리용 물질 45종 가운데 수단 이름에 해당하는 항목입니다(2026년 6월 29일 시행 기준).
            언어모델 두 종류가 따로 분류해 같은 항목으로 본 이름에만 붙였습니다. 고삼·황련처럼 식물 이름만 적힌 수단은 쓰는 방법에 따라 21번(우리거나 달여서 뿌릴 때) 또는 43번(밭에 심어서 쓸 때)으로 적었고, 그 밖에 정하기 어려운 것에는 붙이지 않았습니다.
            전문가가 검수한 것은 아니며, 항목이 붙어 있어도 제품마다 허용 여부가 다릅니다.
          </p>
        )}
      >
        농촌진흥청과 소속 기관·도 농업기술원의 유기농업·재배 기술 문헌에서 정리 · 자재는 쓰기 전에 유기농업자재 공시와 인증 기준 확인
      </SourceNote>
    </PageFrame>
  )
}
