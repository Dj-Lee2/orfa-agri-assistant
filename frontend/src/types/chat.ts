export interface Conversation {
  id: string
  title: string
  created_at: string
  updated_at: string
  // 사이드바 '고정' — pinned 컬럼 마이그레이션 이전 응답엔 없을 수 있다.
  pinned?: boolean
}
