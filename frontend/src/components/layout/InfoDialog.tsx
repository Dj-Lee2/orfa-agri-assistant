import { COST_FORECAST_URL, FARMNOW_MARKET_URL, JIWONMOA_FARMER_URL, NAV_ITEMS } from './nav-items'
import { useState, useEffect, type ReactElement } from 'react'
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { Info, Sprout, BookOpen, MessageSquare, ChevronDown, ExternalLink, FileText } from 'lucide-react'
import { fetchDocuments } from '@/api/dashboard'

interface DocInfo {
  id: string
  filename: string
  title: string
  total_pages: number
  ingested_at: string
  kind?: 'organic' | 'general'
  metadata?: { document_type?: 'markdown' | 'pdf'; publish_url?: string } | null
}

const DOC_GROUPS: { kind: 'organic' | 'general'; label: string }[] = [
  { kind: 'organic', label: '유기농업 매뉴얼' },
  { kind: 'general', label: '일반 재배기술 자료(관행 농법 포함)' },
]

/** trigger: 사이드바 바닥 줄처럼 다른 모양으로 열고 싶을 때(없으면 동그란 ⓘ 아이콘 단추) */
export default function InfoDialog({ trigger }: { trigger?: ReactElement } = {}) {
  const [open, setOpen] = useState(false)
  const [docsExpanded, setDocsExpanded] = useState(false)
  const [dbDocs, setDbDocs] = useState<DocInfo[]>([])

  useEffect(() => {
    if (open && dbDocs.length === 0) {
      fetchDocuments().then((data) => setDbDocs(data.documents || []))
    }
  }, [open, dbDocs.length])

  const docsOf = (kind: 'organic' | 'general') => dbDocs.filter((doc) => (doc.kind ?? 'organic') === kind)

  const openDoc = (doc: DocInfo) => {
    if (doc.metadata?.document_type === 'markdown') {
      const url = doc.metadata.publish_url
      if (url) window.open(url, '_blank')
      return
    }
    window.open(`/api/pdf/${encodeURIComponent(doc.filename)}`, '_blank')
  }

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {trigger ? <DialogTrigger render={trigger} /> : (
      <Tooltip>
        <TooltipTrigger render={
          <DialogTrigger render={
            <button
              type="button"
              aria-label="사이트 안내 열기"
              className="flex size-11 items-center justify-center rounded-[var(--orfa-radius-control)] text-[var(--orfa-text-soft)] transition-colors hover:bg-[var(--orfa-tint)] hover:text-[var(--orfa-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          } />
        }>
          <Info className="size-[23px]" strokeWidth={1.8} />
        </TooltipTrigger>
        <TooltipContent side="bottom">사이트 안내</TooltipContent>
      </Tooltip>
      )}

      <DialogContent className="sm:max-w-2xl max-h-[85dvh] overflow-y-auto overscroll-contain">
        <DialogHeader>
          <DialogTitle className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">사이트 안내</DialogTitle>
        </DialogHeader>

        {/* min-w-0: 긴 매뉴얼 이름(한 줄 말줄임)이 창의 격자 칸을 넓혀 가로로 넘치지 않게 */}
        <div className="min-w-0 space-y-5 text-[1.0625rem] text-[var(--orfa-text-soft)] leading-relaxed">
          {/* 사이트 소개 */}
          <section>
            <h3 className="flex items-center gap-1.5 font-semibold text-[1.0625rem] text-[var(--orfa-ink)] mb-2">
              <MessageSquare className="w-5 h-5 text-[var(--orfa-brand)]" strokeWidth={2} />
              사이트 소개
            </h3>
            <p>
              ORFA는 등록된 유기농업 매뉴얼을 중심으로 일반 재배기술 자료를 함께 참고해 답하는 문서 상담과 기상·토양·비료·자재·시세 조회 도구를 함께 제공하는 영농 도우미입니다. 답변마다 참고한 문서명·쪽수와 발췌문이 붙고, 출처를 누르면 해당 페이지 원문으로 바로 이동합니다.
            </p>
            <p className="mt-2 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-brand-softer)] px-3 py-2 text-[1.0625rem] text-[var(--orfa-ink)]">
              기능별 지원 작목 범위가 다르며, 일부 작목은 비료 처방 등 일부 기능만 제공됩니다. 현장 판단과 지역 지도기관 권고를 함께 확인해 주세요.
            </p>
          </section>

          {/* 답변 방식 안내 */}
          <section>
            <h3 className="flex items-center gap-1.5 font-semibold text-[1.0625rem] text-[var(--orfa-ink)] mb-2">
              <Info className="w-5 h-5 text-[var(--orfa-brand)]" strokeWidth={2} />
              답변 방식
            </h3>
            <p>
              기본 답변은 등록된 매뉴얼과 공식 웹 자료를 우선 근거로 빠르게 답합니다. <strong className="font-semibold text-[var(--orfa-ink)]">고급 답변</strong>을 켜면 더 넓은 농업 지식까지 참고하되, 자료 근거가 부족한 부분은 답변 안에 표시합니다.
            </p>
            {/* 음성 입력 개인정보 한 줄(merged #17) — 서버는 녹음을 메모리에서 외부 전사 API로만 넘기고 파일·DB에 남기지 않는다(backend/routers/chat.py transcribe_audio) */}
            <p className="mt-2">음성 입력은 글자로 바꾸기 위해 외부 AI(OpenAI)로 보내며, ORFA는 녹음을 저장하지 않습니다.</p>
          </section>

          {/* 답변 출처 안내 — 출처 UI(색상·스니펫·페이지 점프)와 짝, 기능 변경 시 함께 갱신 */}
          <section>
            <h3 className="flex items-center gap-1.5 font-semibold text-[1.0625rem] text-[var(--orfa-ink)] mb-2">
              <FileText className="w-5 h-5 text-[var(--orfa-brand)]" strokeWidth={2} />
              답변 출처
            </h3>
            <p>
              모든 답변에는 근거가 된 출처 목록이 붙습니다. <strong className="font-semibold text-[var(--orfa-brand-deep)]">문헌</strong>(매뉴얼)·<strong className="font-semibold text-[var(--orfa-price-down)]">웹 자료</strong>·<strong className="font-semibold text-[#6d28d9]">문서 자료</strong>가 색상으로 구분되고, 각 출처에는 인용된 대목의 발췌문과 쪽수가 표시됩니다. 문헌 출처를 누르면 해당 쪽의 원문 PDF가 열리고, 최신 동향·시세·정책 질문은 웹 검색으로 자동 보강됩니다.
            </p>
          </section>

          {/* DB 매뉴얼 목록 */}
          <section>
            <h3 className="flex items-center gap-1.5 font-semibold text-[1.0625rem] text-[var(--orfa-ink)] mb-2">
              <BookOpen className="w-5 h-5 text-[var(--orfa-brand)]" strokeWidth={2} />
              등록된 매뉴얼
            </h3>
            <button
              onClick={() => setDocsExpanded(!docsExpanded)}
              disabled={dbDocs.length === 0}
              className="inline-flex items-center gap-1.5 text-[1.0625rem] text-[var(--orfa-brand-deep)] hover:text-[var(--orfa-ink)] font-medium transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-default"
            >
              {dbDocs.length > 0
                ? `총 ${dbDocs.length}종 — 유기농업 매뉴얼 ${docsOf('organic').length}종 · 일반 재배기술 자료 ${docsOf('general').length}종`
                : '매뉴얼 목록을 불러오는 중...'}
              {dbDocs.length > 0 && (
                <ChevronDown
                  className={`w-4 h-4 transition-transform duration-150 ease-out motion-reduce:transition-none ${docsExpanded ? 'rotate-180' : ''}`}
                  strokeWidth={2}
                />
              )}
            </button>
            <p className="mt-1.5 text-[1rem] text-[var(--orfa-muted)]">
              일반 재배기술 자료는 작물 특성·재배 시기·증상 진단에만 참고하고, 그 안의 합성농약·화학비료 처방은 유기 재배 방법으로 안내하지 않습니다.
            </p>
            {docsExpanded && dbDocs.length > 0 && (
              <div className="mt-3 max-h-[320px] space-y-4 overflow-y-auto overscroll-contain">
                {DOC_GROUPS.map((group) => (
                  <div key={group.kind}>
                    <h4 className="mb-1.5 text-[1rem] font-semibold text-[var(--orfa-ink)]">
                      {group.label} <span className="font-normal text-[var(--orfa-muted)]">{docsOf(group.kind).length}종</span>
                    </h4>
                    <ul className="space-y-1.5">
                      {docsOf(group.kind).map((doc) => {
                      const isNote = doc.metadata?.document_type === 'markdown'
                      const noUrl = isNote && !doc.metadata?.publish_url
                      return (
                        <li
                          key={doc.id}
                          onClick={() => openDoc(doc)}
                          className={`flex items-start gap-2 rounded-[var(--orfa-radius-control)] px-3 py-2.5 transition-colors ${
                            noUrl ? 'bg-[var(--orfa-surface-soft)] cursor-default opacity-70' : 'bg-[var(--orfa-surface-soft)] cursor-pointer hover:bg-[var(--orfa-brand-softer)]'
                          }`}
                        >
                          <BookOpen className="w-5 h-5 text-[var(--orfa-muted)] mt-0.5 shrink-0" strokeWidth={1.5} />
                          <div className="min-w-0 flex-1">
                            <p className="font-medium text-[1.0625rem] text-[var(--orfa-ink)] flex items-start gap-1.5">
                              {/* 책 이름이 길어(농업기술길잡이 …) 말줄임하면 구별되는 뒷부분이 잘린다 — 줄을 바꿔 다 보이게 */}
                              <span className="min-w-0 break-words">{doc.title || doc.filename}</span>
                              {isNote && (
                                <span className="shrink-0 inline-block px-1.5 py-0.5 rounded-[var(--orfa-radius-control)] text-[0.9375rem] font-medium bg-[var(--orfa-brand-softer)] text-[var(--orfa-brand)]">
                                  문서
                                </span>
                              )}
                            </p>
                            {isNote
                              ? <p className="text-[1rem] text-[var(--orfa-muted)]">{noUrl ? '원문 바로열기 없음' : '연결 문서'}</p>
                              : doc.total_pages
                                ? <p className="text-[1rem] text-[var(--orfa-muted)]">{doc.total_pages}페이지</p>
                                : null}
                          </div>
                          {!noUrl && <ExternalLink className="w-4 h-4 text-[var(--orfa-faint)] mt-0.5 shrink-0" strokeWidth={1.5} />}
                        </li>
                      )
                    })}
                    </ul>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* 기능 안내 */}
          <section>
            <h3 className="flex items-center gap-1.5 font-semibold text-[1.0625rem] text-[var(--orfa-ink)] mb-2">
              <Sprout className="w-5 h-5 text-[var(--orfa-brand)]" strokeWidth={2} />
              주요 기능
            </h3>
            {/* 사이드바 메뉴(nav-items.ts)를 그대로 따라간다 — 메뉴를 바꾸면 여기도 저절로 바뀐다. */}
            <div className="space-y-2.5">
              {NAV_ITEMS.map((item) => {
                const ItemIcon = item.icon
                return (
                  <FeatureItem
                    key={item.href}
                    icon={<ItemIcon className="w-5 h-5" strokeWidth={1.5} />}
                    title={item.label}
                    desc={FEATURE_DESC[item.href] ?? ''}
                  />
                )
              })}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  )
}

const FEATURE_DESC: Record<string, string> = {
  '/map': '전국 기온·강수 흐름과 시군구·필지별 토양 화학성 지도',
  '/weather': '읍·면·동 현재 기상과 기상특보, 오늘 농작업 판단',
  '/soil': '주소·필지로 검정 결과 조회와 성분 해석',
  '/fertilizer': '흙토람 기준 496개 작물 처방과 준비량 요약',
  '/crop': '작물 통합 검색과 병해충 증상·방제',
  '/materials': '공시 자재 검색과 최신 목록 확인',
  '/pest-control': '작물·병해충별 유기 방제 수단과 허용물질 항목·출처 문헌',
  [FARMNOW_MARKET_URL]: 'KAMIS 품목별 시세표 — 형제 사이트 팜나우(farmnow.tech, 새 창)',
  [COST_FORECAST_URL]: '품목별 앞으로의 도매가 예측 — 형제 사이트(cost.orfa.shop, 새 창)',
  '/calendar': '작물·심는 날 기준 작기 일정과 물 관리',
  '/diary': '일지 기록과 농작업일정·재배 정보',
  '/research': 'ScienceON (KISTI) 논문·연구보고서 검색과 상세 서지정보',
  'https://soil.orfa.shop': '토양건강성 지수(SHI)·등급 분석 — 형제 사이트(soil.orfa.shop, 새 창)',
  [JIWONMOA_FARMER_URL]: '농업인 대상 모집 공고 — 형제 사이트 지원모아(jiwonmoa.orfa.shop, 새 창)',
}

function FeatureItem({ icon, title, desc }: { icon: React.ReactNode; title: string; desc: string }) {
  return (
    <div className="flex items-start gap-2.5">
      <div className="mt-0.5 text-[var(--orfa-muted)] shrink-0">{icon}</div>
      <div>
        <p className="font-medium text-[1.0625rem] text-[var(--orfa-ink)]">{title}</p>
        <p className="text-[1rem] text-[var(--orfa-muted)]">{desc}</p>
      </div>
    </div>
  )
}
