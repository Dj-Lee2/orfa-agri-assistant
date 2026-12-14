import FertilizerFlow from './fertilizer/FertilizerFlow'
import { PageFrame, SourceNote } from '../system'
import { API_SOURCE } from '../../lib/fertilizer-calculations'

// 비료 처방 — 노드 흐름 한 화면(필지 → 작물·면적 → 처방 성분량 → 퇴비·유기자재 → 복합비료 → 단일 비료 → 준비할 것).
export default function FertilizerPage() {
  return (
    <PageFrame title="비료 처방" width="wide">
      <FertilizerFlow />
      <SourceNote>{API_SOURCE} · 토양검정값: 농촌진흥청 흙토람 · 퇴비·비료 성분은 예시값이니 제품 성분표로 고쳐 쓰세요</SourceNote>
    </PageFrame>
  )
}
