import type { FertilizerPrescriptionItem, SoilItem } from '../../../types/dashboard'
import {
  NUTRIENT_LABELS,
  calculateProductAmount,
  calculateProductAmountFromNutrient,
  formatAreaLabel,
  formatBlendAmount,
  formatBlendedContent,
  formatFertilizerAmount,
  formatOptionalAmount,
  formatRemainingAmount,
  scalePrescriptionRows,
  type AreaUnit,
  type OrganicMaterialPreset,
} from '../../../lib/fertilizer-calculations'
import type {
  BlendedFertilizerCandidate,
  BlendedFertilizerPlan,
  BlendedFertilizerPreset,
  NutrientAmounts,
} from '../../../lib/fertilizer-blend-planning'
import PrescriptionCard from './PrescriptionCard'
import SoilInterpretationCard from './SoilInterpretationCard'

type PrescriptionResultSectionProps = {
  data: FertilizerPrescriptionItem
  selectedSoil: SoilItem | null
  soilAddress: string
  areaValue: string
  areaUnit: AreaUnit
  areaFactor: number | null
  areaMultiplierLabel: string
  nProductLabel: string
  pProductLabel: string
  kProductLabel: string
  nContentPercent: number
  pContentPercent: number
  kContentPercent: number
  organicMaterialPreset: OrganicMaterialPreset
  organicAmountKg: string
  organicContent: { n: number; p: number; k: number }
  organicAvailability: number
  requiredN: number | null
  requiredP: number | null
  requiredK: number | null
  organicCreditN: number | null
  organicCreditP: number | null
  organicCreditK: number | null
  remainingN: number | null
  remainingP: number | null
  remainingK: number | null
  blendedPlan: BlendedFertilizerPlan | null
  blendedFertilizerPreset: BlendedFertilizerPreset
  blendedContent: NutrientAmounts
  blendedCandidatePlans: BlendedFertilizerCandidate[]
  blendedFertilizerCode: string
  handleBlendedFertilizerChange: (code: string) => void
}

export default function PrescriptionResultSection({
  data,
  selectedSoil,
  soilAddress,
  areaValue,
  areaUnit,
  areaFactor,
  areaMultiplierLabel,
  nProductLabel,
  pProductLabel,
  kProductLabel,
  nContentPercent,
  pContentPercent,
  kContentPercent,
  organicMaterialPreset,
  organicAmountKg,
  organicContent,
  organicAvailability,
  requiredN,
  requiredP,
  requiredK,
  organicCreditN,
  organicCreditP,
  organicCreditK,
  remainingN,
  remainingP,
  remainingK,
  blendedPlan,
  blendedFertilizerPreset,
  blendedContent,
  blendedCandidatePlans,
  blendedFertilizerCode,
  handleBlendedFertilizerChange,
}: PrescriptionResultSectionProps) {
  return (
    <>
          <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-2 mb-4">
            <div>
              <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)]">{data.crop_name}</p>
              <p className="text-[1.0625rem] text-[var(--orfa-faint)] mt-1">{data.address || selectedSoil?.address || soilAddress}</p>
              {data.rice_qlt_name && <p className="text-[1.0625rem] text-[var(--orfa-muted)] mt-0.5">쌀품질: {data.rice_qlt_name}</p>}
            </div>
            <p className="text-[1.0625rem] text-[var(--orfa-faint)]">단위: kg/10a</p>
          </div>
          <SoilInterpretationCard soil={selectedSoil} />

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-4">
            <PrescriptionCard
              title="밑거름 성분 처방량"
              subtitle="파종·정식 전 토양에 넣는 비료 성분"
              rows={[
                { label: '질소 (N)', value: data.pre_n },
                { label: '인산 (P)', value: data.pre_p },
                { label: '칼리 (K)', value: data.pre_k },
              ]}
            />
            <PrescriptionCard
              title="웃거름 성분 처방량"
              subtitle="생육 중 추가로 주는 비료 성분"
              rows={[
                { label: '질소 (N)', value: data.post_n },
                { label: '인산 (P)', value: data.post_p },
                { label: '칼리 (K)', value: data.post_k },
              ]}
            />
            <div className="md:col-span-2">
              <PrescriptionCard
                title="퇴비 처방량"
                subtitle="가축분퇴비 종류별 밑거름 처방량"
                columns={4}
                rows={[
                  { label: '우분퇴비', value: data.compost_cattl },
                  { label: '돈분퇴비', value: data.compost_pig },
                  { label: '계분퇴비', value: data.compost_chick },
                  { label: '혼합퇴비', value: data.compost_mix },
                ]}
              />
            </div>
          </div>

          <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-brand-softer)] p-4 md:p-5">
            <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between mb-4">
              <div>
                <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)]">면적 환산 총량</p>
                <p className="text-[1.0625rem] text-[var(--orfa-brand-deep)] mt-1">
                  {formatAreaLabel(areaValue, areaUnit)} · 입력 면적 기준 총 투입량 · 10a 처방량의 {areaMultiplierLabel}
                </p>
              </div>
              <span className="text-[1.0625rem] text-[var(--orfa-success)] bg-white border border-[var(--orfa-line)] rounded-[var(--orfa-radius-control)] px-2.5 py-1">kg 총량</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <PrescriptionCard
                title="밑거름 성분 총량"
                subtitle="입력 면적 기준 총 투입량(kg)"
                rows={scalePrescriptionRows([
                  { label: '질소 (N)', value: data.pre_n },
                  { label: '인산 (P)', value: data.pre_p },
                  { label: '칼리 (K)', value: data.pre_k },
                ], areaFactor)}
              />
              <PrescriptionCard
                title="웃거름 성분 총량"
                subtitle="입력 면적 기준 총 투입량(kg)"
                rows={scalePrescriptionRows([
                  { label: '질소 (N)', value: data.post_n },
                  { label: '인산 (P)', value: data.post_p },
                  { label: '칼리 (K)', value: data.post_k },
                ], areaFactor)}
              />
              <div className="md:col-span-2">
                <PrescriptionCard
                  title="퇴비 총량"
                  subtitle="입력 면적 기준 총 투입량(kg)"
                  columns={4}
                  rows={scalePrescriptionRows([
                    { label: '우분퇴비', value: data.compost_cattl },
                    { label: '돈분퇴비', value: data.compost_pig },
                    { label: '계분퇴비', value: data.compost_chick },
                    { label: '혼합퇴비', value: data.compost_mix },
                  ], areaFactor)}
                />
              </div>
            </div>
          </div>

          <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-brand-softer)] p-4 md:p-5">
            <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between mb-4">
              <div>
                <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)]">제품량 환산</p>
                <p className="text-[1.0625rem] text-[var(--orfa-brand)] mt-1">
                  단일 성분 비료 기준 · {formatAreaLabel(areaValue, areaUnit)}에 필요한 제품 준비량입니다.
                </p>
              </div>
              <span className="text-[1.0625rem] text-[var(--orfa-brand)] bg-white border border-[var(--orfa-line)] rounded-[var(--orfa-radius-control)] px-2.5 py-1">성분함량 역산</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <PrescriptionCard
                title="밑거름 제품량"
                subtitle="성분량 ÷ 제품 성분함량 × 100"
                rows={[
                  { label: nProductLabel, value: calculateProductAmount(data.pre_n, nContentPercent, areaFactor) },
                  { label: pProductLabel, value: calculateProductAmount(data.pre_p, pContentPercent, areaFactor) },
                  { label: kProductLabel, value: calculateProductAmount(data.pre_k, kContentPercent, areaFactor) },
                ]}
              />
              <PrescriptionCard
                title="웃거름 제품량"
                subtitle="성분량 ÷ 제품 성분함량 × 100"
                rows={[
                  { label: nProductLabel, value: calculateProductAmount(data.post_n, nContentPercent, areaFactor) },
                  { label: pProductLabel, value: calculateProductAmount(data.post_p, pContentPercent, areaFactor) },
                  { label: kProductLabel, value: calculateProductAmount(data.post_k, kContentPercent, areaFactor) },
                ]}
              />
            </div>
          </div>

          <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-warning-line)] bg-[var(--orfa-warning-soft)] p-4 md:p-5">
            <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between mb-4">
              <div>
                <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)]">유기자재 양분 크레딧</p>
                <p className="text-[1.0625rem] text-[var(--orfa-warning)] mt-1">
                  {organicMaterialPreset.name} {Number(organicAmountKg || 0).toLocaleString('ko-KR')}kg · N {organicContent.n}% · P₂O₅ {organicContent.p}% · K₂O {organicContent.k}% · 당년 이용률 {organicAvailability}%
                </p>
              </div>
              <span className="text-[1.0625rem] text-[var(--orfa-warning)] bg-white border border-[var(--orfa-warning-line)] rounded-[var(--orfa-radius-control)] px-2.5 py-1">제품 성분표 기준 보정 필요</span>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-[repeat(3,minmax(0,1fr))] gap-4">
              <PrescriptionCard
                title="처방 필요량"
                subtitle="밑거름+웃거름 · 입력 면적 기준 kg"
                rows={[
                  { label: '질소 (N)', value: formatOptionalAmount(requiredN) },
                  { label: '인산 (P₂O₅)', value: formatOptionalAmount(requiredP) },
                  { label: '칼리 (K₂O)', value: formatOptionalAmount(requiredK) },
                ]}
              />
              <PrescriptionCard
                title="공급 가능량"
                subtitle="투입량×성분함량×당년 이용률"
                rows={[
                  { label: '질소 (N)', value: formatOptionalAmount(organicCreditN) },
                  { label: '인산 (P₂O₅)', value: formatOptionalAmount(organicCreditP) },
                  { label: '칼리 (K₂O)', value: formatOptionalAmount(organicCreditK) },
                ]}
              />
              <PrescriptionCard
                title="부족분"
                subtitle="처방 필요량에서 유기자재 공급량 차감"
                rows={[
                  { label: '질소 (N)', value: formatRemainingAmount(requiredN, organicCreditN) },
                  { label: '인산 (P₂O₅)', value: formatRemainingAmount(requiredP, organicCreditP) },
                  { label: '칼리 (K₂O)', value: formatRemainingAmount(requiredK, organicCreditK) },
                ]}
              />
            </div>
            <div className="mt-4">
              <PrescriptionCard
                title="보정 후 추가 제품량"
                subtitle="유기자재 공급 가능량을 뺀 부족분 기준"
                rows={[
                  { label: nProductLabel, value: calculateProductAmountFromNutrient(remainingN, nContentPercent) },
                  { label: pProductLabel, value: calculateProductAmountFromNutrient(remainingP, pContentPercent) },
                  { label: kProductLabel, value: calculateProductAmountFromNutrient(remainingK, kContentPercent) },
                ]}
              />
            </div>
          </div>

          <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-teal-line)] bg-[var(--orfa-teal-soft)] p-4 md:p-5">
            <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between mb-4">
              <div>
                <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)]">복합비료 최적 배합</p>
                <p className="text-[1.0625rem] text-[var(--orfa-teal)] mt-1">
                  유기자재 차감 후 부족분 기준 · 과잉 방지형 1차 투입량과 남은 보완량입니다.
                </p>
              </div>
              <span className="text-[1.0625rem] text-[var(--orfa-teal)] bg-white border border-[var(--orfa-teal-line)] rounded-[var(--orfa-radius-control)] px-2.5 py-1">허용자재 여부 확인</span>
            </div>
            {blendedPlan ? (
              <>
                <div className="grid grid-cols-1 md:grid-cols-[repeat(3,minmax(0,1fr))] gap-3 mb-4">
                  <div className="rounded-[var(--orfa-radius-panel)] bg-white border border-[var(--orfa-teal-line)] p-3">
                    <p className="text-[1.0625rem] text-[var(--orfa-muted)]">권장 1차 투입량</p>
                    <p className="mt-1 text-[1.375rem] font-semibold text-[var(--orfa-teal)]">{formatBlendAmount(blendedPlan.amountKg)}</p>
                  </div>
                  <div className="rounded-[var(--orfa-radius-panel)] bg-white border border-[var(--orfa-teal-line)] p-3">
                    <p className="text-[1.0625rem] text-[var(--orfa-muted)]">기준 성분</p>
                    <p className="mt-1 text-[1.25rem] font-semibold text-[var(--orfa-teal)]">{NUTRIENT_LABELS[blendedPlan.limitingKind]}</p>
                  </div>
                  <div className="rounded-[var(--orfa-radius-panel)] bg-white border border-[var(--orfa-teal-line)] p-3">
                    <p className="text-[1.0625rem] text-[var(--orfa-muted)]">선택 제품 성분비</p>
                    <p className="mt-1 text-[1.0625rem] font-semibold text-[var(--orfa-teal)]">{blendedFertilizerPreset.name}</p>
                    <p className="text-[1.0625rem] text-[var(--orfa-teal)] mt-1">{formatBlendedContent(blendedContent)}</p>
                  </div>
                </div>
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <PrescriptionCard
                    title="복합비료 공급량"
                    subtitle="선택 제품 1차 투입량이 공급하는 성분량"
                    rows={[
                      { label: NUTRIENT_LABELS.n, value: formatOptionalAmount(blendedPlan.supplied.n) },
                      { label: NUTRIENT_LABELS.p, value: formatOptionalAmount(blendedPlan.supplied.p) },
                      { label: NUTRIENT_LABELS.k, value: formatOptionalAmount(blendedPlan.supplied.k) },
                    ]}
                  />
                  <PrescriptionCard
                    title="남은 부족분"
                    subtitle="복합비료 투입 후 추가 보완이 필요한 성분"
                    rows={[
                      { label: NUTRIENT_LABELS.n, value: formatOptionalAmount(blendedPlan.remaining.n) },
                      { label: NUTRIENT_LABELS.p, value: formatOptionalAmount(blendedPlan.remaining.p) },
                      { label: NUTRIENT_LABELS.k, value: formatOptionalAmount(blendedPlan.remaining.k) },
                    ]}
                  />
                  <PrescriptionCard
                    title="초과 위험량"
                    subtitle="0이면 선택량 안에서는 과잉을 피한 상태"
                    rows={[
                      { label: NUTRIENT_LABELS.n, value: formatOptionalAmount(blendedPlan.excess.n) },
                      { label: NUTRIENT_LABELS.p, value: formatOptionalAmount(blendedPlan.excess.p) },
                      { label: NUTRIENT_LABELS.k, value: formatOptionalAmount(blendedPlan.excess.k) },
                    ]}
                  />
                  <PrescriptionCard
                    title="단일 성분 보완 제품량"
                    subtitle="남은 부족분을 선택 단일 제품으로 보완할 때"
                    rows={[
                      { label: nProductLabel, value: calculateProductAmountFromNutrient(blendedPlan.remaining.n, nContentPercent) },
                      { label: pProductLabel, value: calculateProductAmountFromNutrient(blendedPlan.remaining.p, pContentPercent) },
                      { label: kProductLabel, value: calculateProductAmountFromNutrient(blendedPlan.remaining.k, kContentPercent) },
                    ]}
                  />
                </div>
              </>
            ) : (
              <p className="rounded-[var(--orfa-radius-panel)] bg-white border border-[var(--orfa-teal-line)] p-4 text-[1.0625rem] text-[var(--orfa-teal)]">
                부족분 또는 제품 성분함량이 없어 배합을 계산할 수 없습니다.
              </p>
            )}

            <div className="mt-5 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-teal-line)] bg-white/70 p-4">
              <div className="flex flex-col gap-1 md:flex-row md:items-end md:justify-between mb-3">
                <div>
                  <p className="text-[1.0625rem] font-semibold text-[var(--orfa-teal)]">복합비료 후보 비교</p>
                </div>
                <span className="w-fit rounded-[var(--orfa-radius-control)] bg-[var(--orfa-brand-softer)] border border-[var(--orfa-teal-line)] px-2.5 py-1 text-[1.0625rem] text-[var(--orfa-teal)]">부족·초과 균형점수</span>
              </div>
              {blendedCandidatePlans.length > 0 ? (
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
                  {/* ⑤와 같은 순서: 화학비료가 아닌 후보를 먼저, 화학비료(일반 재배용)는 뒤에 이름을 달리해 둔다 */}
                  {[...blendedCandidatePlans.filter((candidate) => !candidate.chemical), ...blendedCandidatePlans.filter((candidate) => candidate.chemical)].slice(0, 4).map((candidate, index) => (
                    <div key={candidate.code} className="rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-teal-line)] bg-white p-3">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <p className="text-[1.0625rem] font-semibold text-[var(--orfa-teal)]">{candidate.chemical ? '화학비료(일반 재배용)' : `추천 후보 ${index + 1}`} · {candidate.statusLabel}</p>
                          <p className="mt-1 text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">{candidate.name}</p>
                          <p className="mt-1 text-[1.0625rem] leading-5 text-[var(--orfa-muted)]">{candidate.note} · {formatBlendedContent(candidate.content)}</p>
                        </div>
                        <div className="text-right">
                          <p className="text-[1.375rem] font-semibold text-[var(--orfa-teal)]">{candidate.fitScore}</p>
                          <p className="text-[1.0625rem] text-[var(--orfa-muted)]">점</p>
                        </div>
                      </div>
                      <div className="mt-3 grid grid-cols-2 gap-2 text-[1.0625rem]">
                        <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-teal-soft)] p-2">
                          <p className="text-[var(--orfa-muted)]">1차 투입량</p>
                          <p className="mt-0.5 font-semibold text-[var(--orfa-teal)]">{formatBlendAmount(candidate.amountKg)}</p>
                        </div>
                        <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-teal-soft)] p-2">
                          <p className="text-[var(--orfa-muted)]">기준 성분</p>
                          <p className="mt-0.5 font-semibold text-[var(--orfa-teal)]">{NUTRIENT_LABELS[candidate.limitingKind]}</p>
                        </div>
                        <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface-soft)] p-2">
                          <p className="text-[var(--orfa-muted)]">잔여 부족분 합계</p>
                          <p className="mt-0.5 font-semibold text-[var(--orfa-ink)]">{formatFertilizerAmount(candidate.shortageTotal)} kg</p>
                        </div>
                        <div className="rounded-[var(--orfa-radius-control)] bg-[var(--orfa-surface-soft)] p-2">
                          <p className="text-[var(--orfa-muted)]">초과 위험 합계</p>
                          <p className="mt-0.5 font-semibold text-[var(--orfa-ink)]">{formatFertilizerAmount(candidate.excessTotal)} kg</p>
                        </div>
                      </div>
                      {candidate.code !== blendedFertilizerCode && (
                        <button
                          type="button"
                          onClick={() => handleBlendedFertilizerChange(candidate.code)}
                          className="mt-3 w-full rounded-[var(--orfa-radius-control)] border border-[var(--orfa-teal-line)] px-3 py-2 text-[1.0625rem] font-medium text-[var(--orfa-teal)] hover:bg-[var(--orfa-teal-soft)] transition-colors"
                        >
                          선택한 제품으로 바꾸기
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                <p className="rounded-[var(--orfa-radius-panel)] bg-white border border-[var(--orfa-teal-line)] p-4 text-[1.0625rem] text-[var(--orfa-teal)]">비교할 부족분이 없어 복합비료 후보 순위를 만들지 않았습니다.</p>
              )}
            </div>
          </div>

          {/* 안전 고지는 여기 한 곳으로 통합 — 단계·카드마다 반복하지 않는다(오너 지시) */}
          <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-surface-soft)] p-4 text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)]">
            <p className="font-semibold text-[var(--orfa-ink)]">투입 전 확인</p>
            <ul className="mt-2 space-y-1">
              <li>• 면적 환산·제품량은 10a 처방 기준 보조 계산이므로 실제 투입 전 제품 성분표로 보정하세요.</li>
              <li>• 유기자재·복합비료는 유기농 허용자재 여부를 확인하고, 초과 성분이 생기면 투입을 보류하세요.</li>
              <li>• 최종 시비 판단은 작물 생육단계와 지역 지도기관 권고를 함께 확인하세요.</li>
            </ul>
          </div>
    </>
  )
}
