import type { FertilizerPrescriptionItem, SoilItem } from '../../../types/dashboard'
import {
  API_SOURCE,
  NUTRIENT_LABELS,
  amountText,
  formatBlendAmount,
  schedulePeriod,
} from '../../../lib/fertilizer-calculations'
import type { BlendedFertilizerPlan, NutrientKind } from '../../../lib/fertilizer-blend-planning'
import type { PreparationRow } from './types'
import {
  formatPreparationKg,
  isPositivePreparationAmount,
  pickPrimaryCompostPrepRow,
} from './shared'

export default function FertilizerPrintSheet({
  data,
  soil,
  soilAddress,
  areaLabel,
  areaMultiplierLabel,
  blendedName,
  blendedPlan,
  singleProductRows,
  compostPrepRows,
  organicMaterialName,
  organicAmountKg,
  organicAvailability,
  cultivationStartDate,
  required,
  remaining,
  onPrint,
}: {
  data: FertilizerPrescriptionItem
  soil: SoilItem | null
  soilAddress: string
  areaLabel: string
  areaMultiplierLabel: string
  blendedName: string
  blendedPlan: BlendedFertilizerPlan | null
  singleProductRows: PreparationRow[]
  compostPrepRows: PreparationRow[]
  organicMaterialName: string
  organicAmountKg: string
  organicAvailability: number
  cultivationStartDate: string
  required: Record<NutrientKind, number | null>
  remaining: Record<NutrientKind, number | null>
  onPrint: () => void
}) {
  const address = data.address || soil?.address || soilAddress || '주소 미입력'
  const mainCompost = pickPrimaryCompostPrepRow(compostPrepRows)
  const visibleSingleProductRows = singleProductRows.some((row) => isPositivePreparationAmount(row.value))
    ? singleProductRows.filter((row) => isPositivePreparationAmount(row.value))
    : singleProductRows
  const blendAmountLabel = blendedPlan ? formatBlendAmount(blendedPlan.amountKg) : '계산 조건 확인'
  const blendSummary = blendedPlan
    ? `${blendedName} · 기준 ${NUTRIENT_LABELS[blendedPlan.limitingKind]} · 남은 보완 N ${amountText(blendedPlan.remaining.n)}, P₂O₅ ${amountText(blendedPlan.remaining.p)}, K₂O ${amountText(blendedPlan.remaining.k)}`
    : '복합비료 계산 조건을 확인하고 단일 제품량을 우선 사용하십시오.'
  const organicAmount = Number(organicAmountKg || 0)
  const organicAmountLabel = Number.isFinite(organicAmount) ? organicAmount.toLocaleString('ko-KR') : '입력값 확인'
  const scheduleRows = [
    { label: '퇴비·유기자재 토양 혼화', period: schedulePeriod(cultivationStartDate, -21, -14), memo: '미숙퇴비, 염류, 토양수분을 먼저 확인합니다.' },
    { label: '밑거름·복합비료 1차 투입', period: schedulePeriod(cultivationStartDate, -7, 0), memo: '제품 성분표 기준으로 중복 시비를 피합니다.' },
    { label: '웃거름 분할 점검', period: schedulePeriod(cultivationStartDate, 14, 28), memo: '엽색, 강우, 관수 상태를 보고 나누어 조정합니다.' },
  ]

  return (
    <section className="fertilizer-print-sheet mt-4 hidden rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-brand-soft)] bg-white p-4 shadow-sm print:block md:p-5">
      <div className="print:hidden mb-4 flex flex-col gap-3 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-brand-softer)] p-3 md:flex-row md:items-center md:justify-between">
        <div>
          <p className="text-[1.125rem] font-semibold text-[var(--orfa-brand-deep)]">농가용 1장 처방서</p>
          <p className="mt-1 text-[1.0625rem] leading-5 text-[var(--orfa-brand-deep)]">결과 핵심만 A4 한 장에 맞춰 인쇄하거나 PDF로 저장해 현장에서 확인하십시오.</p>
        </div>
        <button
          type="button"
          onClick={onPrint}
          className="rounded-[var(--orfa-radius-panel)] bg-[var(--orfa-brand)] px-4 py-2.5 text-[1.0625rem] font-medium text-white transition-colors hover:bg-[var(--orfa-brand-deep)]"
        >
          처방서 인쇄
        </button>
      </div>

      <div className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-white p-4 text-[var(--orfa-ink)]">
        <div className="flex flex-col gap-3 border-b border-[var(--orfa-line)] pb-4 md:flex-row md:items-start md:justify-between">
          <div>
            <span className="inline-flex rounded-[var(--orfa-radius-control)] bg-[var(--orfa-brand-softer)] px-2.5 py-1 text-[1.0625rem] font-semibold text-[var(--orfa-brand)]">농가용 1장 처방서</span>
            <h3 className="mt-2 text-[1.375rem] font-semibold text-[var(--orfa-ink)]">{data.crop_name} 비료 처방서</h3>
            <p className="mt-1 text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)]">{address}</p>
          </div>
          <div className="text-left text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)] md:text-right">
            <p>작성일: {new Date().toLocaleDateString('ko-KR')}</p>
            <p>면적: {areaLabel} · 10a 기준 {areaMultiplierLabel}</p>
            <p>출처: {API_SOURCE}</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-[repeat(3,minmax(0,1fr))]">
          <div className="rounded-[var(--orfa-radius-panel)] bg-[var(--orfa-surface-soft)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-muted)]">복합비료 1차 준비</p>
            <p className="mt-1 text-[1.25rem] font-semibold text-[var(--orfa-brand-deep)]">{blendAmountLabel}</p>
            <p className="mt-1 text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)]">{blendSummary}</p>
          </div>
          <div className="rounded-[var(--orfa-radius-panel)] bg-[var(--orfa-surface-soft)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-muted)]">보완 단일 제품</p>
            <div className="mt-2 space-y-1 text-[1.0625rem]">
              {visibleSingleProductRows.map((row) => (
                <p key={row.label} className="flex justify-between gap-2"><span>{row.label}</span><strong>{formatPreparationKg(row.value)}</strong></p>
              ))}
            </div>
          </div>
          <div className="rounded-[var(--orfa-radius-panel)] bg-[var(--orfa-surface-soft)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-muted)]">퇴비·유기자재</p>
            <p className="mt-1 text-[1.25rem] font-semibold text-[var(--orfa-brand-deep)]">{formatPreparationKg(mainCompost.value)}</p>
            <p className="mt-1 text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)]">{mainCompost.label} 기준 · {organicMaterialName} {organicAmountLabel}kg · 이용률 {organicAvailability}%</p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">처방 필요량 · 입력 면적 기준</p>
            <div className="mt-2 grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2 text-center text-[1.0625rem]">
              <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] p-2"><p className="text-[var(--orfa-muted)]">N</p><p className="font-semibold">{amountText(required.n)}</p></div>
              <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] p-2"><p className="text-[var(--orfa-muted)]">P₂O₅</p><p className="font-semibold">{amountText(required.p)}</p></div>
              <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] p-2"><p className="text-[var(--orfa-muted)]">K₂O</p><p className="font-semibold">{amountText(required.k)}</p></div>
            </div>
          </div>
          <div className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">유기자재 차감 후 부족분</p>
            <div className="mt-2 grid grid-cols-[repeat(3,minmax(0,1fr))] gap-2 text-center text-[1.0625rem]">
              <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] p-2"><p className="text-[var(--orfa-muted)]">N</p><p className="font-semibold">{amountText(remaining.n)}</p></div>
              <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] p-2"><p className="text-[var(--orfa-muted)]">P₂O₅</p><p className="font-semibold">{amountText(remaining.p)}</p></div>
              <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface)] p-2"><p className="text-[var(--orfa-muted)]">K₂O</p><p className="font-semibold">{amountText(remaining.k)}</p></div>
            </div>
          </div>
        </div>

        <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-brand-softer)] p-3">
          <p className="text-[1.0625rem] font-semibold text-[var(--orfa-brand-deep)]">작업 일정 메모</p>
          <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-[repeat(3,minmax(0,1fr))]">
            {scheduleRows.map((row) => (
              <div key={row.label} className="rounded-[var(--orfa-radius-control)] bg-white p-2 text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)]">
                <p className="font-semibold text-[var(--orfa-brand)]">{row.label}</p>
                <p className="mt-1 text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">{row.period}</p>
                <p className="mt-1">{row.memo}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-warning-line)] bg-[var(--orfa-warning-soft)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-warning)]">최종 확인 체크리스트</p>
            <ul className="mt-2 space-y-1 text-[1.0625rem] leading-5 text-[var(--orfa-warning)]">
              <li>□ 제품 라벨·허용자재 확인</li>
              <li>□ 토양수분·EC·강우 예보 확인</li>
              <li>□ 밑거름·웃거름 분할량 확인</li>
              <li>□ 의심 조건은 지역 지도기관과 상담</li>
            </ul>
          </div>
          <div className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-surface)] p-3">
            <p className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">농가 보관용 메모</p>
            <div className="mt-3 space-y-3 text-[1.0625rem] text-[var(--orfa-faint)]">
              <p className="border-b border-dashed border-[var(--orfa-line-strong)] pb-2">시비일:</p>
              <p className="border-b border-dashed border-[var(--orfa-line-strong)] pb-2">실제 투입량:</p>
              <p className="border-b border-dashed border-[var(--orfa-line-strong)] pb-2">생육·날씨 특이사항:</p>
            </div>
          </div>
        </div>

        <p className="mt-4 text-[1.0625rem] leading-5 text-[var(--orfa-muted)]">
          이 처방서는 공식 비료사용처방과 입력값을 농가 보관용으로 재구성한 보조 자료입니다. 실제 투입 전 제품 성분표, 유기농 허용자재 여부, 작물 생육상태, 토양수분·EC, 지역 지도기관 권고를 최종 확인하십시오.
        </p>
      </div>
    </section>
  )
}
