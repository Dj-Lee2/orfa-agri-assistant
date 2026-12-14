import type { SoilItem } from '../../../types/dashboard'
import {
  SOIL_INTERPRETATION_FIELDS,
  formatExamDate,
  type SoilInterpretationField,
} from '../../../lib/fertilizer-calculations'
import { makeSoilFieldCoreMetrics, soilRangeBasisLabel, type SoilFieldCoreMetric, type SoilFieldStatus } from '../../../lib/soil-field-display'
import { soilRangeText } from '../../../lib/soil-parcels'

function parseSoilValue(value?: string) {
  if (!value || value === '-') return null
  const parsed = Number(value.replace(/,/g, '').trim())
  return Number.isFinite(parsed) ? parsed : null
}

function formatSoilValue(value: number | null, unit: string) {
  if (value === null) return '-'
  const digits = Math.abs(value) >= 100 ? 1 : 2
  return `${value.toLocaleString('ko-KR', { maximumFractionDigits: digits })}${unit ? ` ${unit}` : ''}`
}

// 상태 색은 적정 범위 판단을 따른다(토양 검정 화면과 같은 판단 — 점수로 칠하면 '적정'인데 노랑이 될 수 있다)
const STATUS_TONE: Record<SoilFieldStatus, string> = {
  optimal: 'bg-[var(--orfa-brand-softer)] text-[var(--orfa-brand-deep)]',
  low: 'bg-[var(--orfa-warning-soft)] text-[var(--orfa-warning)]',
  high: 'bg-[var(--orfa-warning-soft)] text-[var(--orfa-warning)]',
  no_data: 'bg-[var(--orfa-tint)] text-[var(--orfa-text-soft)]',
}

const STATUS_TEXT: Record<SoilInterpretationField['key'], Partial<Record<SoilFieldStatus, { statusLabel: string; advice: string }>>> = {
  acid: {
    low: { statusLabel: '산성 경향', advice: '석회질 자재·유기물 관리를 먼저 검토하고, 질소의 급격한 투입은 피하세요.' },
    high: { statusLabel: '알칼리 경향', advice: '석회 추가 투입은 보류하고 미량요소 결핍 가능성을 확인하세요.' },
    optimal: { statusLabel: '적정권', advice: '적정권 — 양분 함량과 작물 요구량 중심으로 보면 됩니다.' },
  },
  om: {
    low: { statusLabel: '유기물 낮음', advice: '퇴비·녹비 등 장기 토양개량을 병행하세요. 단기 질소 보충만으로는 부족합니다.' },
    high: { statusLabel: '유기물 높음', advice: '퇴비는 더 늘리기보다 지금 수준을 유지하고, 인산·칼륨이 함께 쌓이는지 확인하세요.' },
    optimal: { statusLabel: '유기물 양호', advice: '퇴비는 양분 공급보다 물리성 유지·완숙도 확인에 초점을 두세요.' },
  },
  vldpha: {
    low: { statusLabel: '인산 낮음', advice: '인산 처방량이 커질 수 있습니다. 토양 혼화·초기 생육 시기를 고려하세요.' },
    high: { statusLabel: '인산 높음', advice: '추가 인산 투입을 줄이고 퇴비·복합비료의 동반 인산을 점검하세요.' },
    optimal: { statusLabel: '인산 양호', advice: '처방량과 제품 P₂O₅ 함량을 맞춰 과잉 축적을 막으세요.' },
  },
  k: {
    low: { statusLabel: '칼륨 낮음', advice: '칼리(K₂O) 비료로 보충이 필요합니다. 칼슘·마그네슘 균형도 확인하세요.' },
    high: { statusLabel: '칼륨 높음', advice: '칼리(K₂O) 투입을 줄이고 칼슘·마그네슘과의 균형을 확인하세요.' },
    optimal: { statusLabel: '칼륨 양호', advice: '제품 선택 시 작물의 염소 민감성과 염류 상태를 함께 보세요.' },
  },
  elcd: {
    high: { statusLabel: '염류 높음', advice: '추가 시비보다 관수·배수·염류 세척을 먼저 검토하세요.' },
    optimal: { statusLabel: '염류 적정', advice: '적정 범위 안 — 생육단계·관수 조건에 맞춰 조절하면 됩니다.' },
  },
}

/** 항목 해석 — 판단은 토양 검정 화면과 같은 적정 범위(농촌진흥청 고시, 토지이용별)로 한다 */
function interpretSoilStatus(field: SoilInterpretationField, soil: SoilItem, metric: SoilFieldCoreMetric | undefined) {
  const value = parseSoilValue(soil[field.key])
  const valueLabel = formatSoilValue(value, field.unit)
  const status: SoilFieldStatus = value === null || !metric ? 'no_data' : metric.status
  const text = STATUS_TEXT[field.key][status]
  if (!text) {
    return { valueLabel, statusLabel: '자료 없음', tone: STATUS_TONE.no_data, advice: '검정 자료가 없어 보정 판단에서 제외하세요.' }
  }
  return { valueLabel, tone: STATUS_TONE[status], ...text }
}

export default function SoilInterpretationCard({ soil }: { soil: SoilItem | null }) {
  if (!soil) return null
  const overallScore = soil.overall_score
  const metrics = Object.fromEntries(makeSoilFieldCoreMetrics(soil).map((metric) => [metric.key, metric]))

  return (
    <div className="mt-4 rounded-[var(--orfa-radius-panel)] border border-[var(--orfa-line)] bg-[var(--orfa-brand-softer)] p-4 md:p-5">
      <div className="flex flex-col gap-2 md:flex-row md:items-start md:justify-between mb-4">
        <div>
          <p className="text-[1.125rem] font-semibold text-[var(--orfa-ink)]">토양검정 해석</p>
          <p className="text-[1.0625rem] text-[var(--orfa-brand)] mt-1">
            {soil.address || '선택 필지'} · 검정일 {formatExamDate(soil.exam_day)} · {soilRangeBasisLabel(soil.exam_type)} 적정 범위 기준
          </p>
        </div>
        <span className="w-fit rounded-[var(--orfa-radius-control)] bg-white border border-[var(--orfa-line)] px-2.5 py-1 text-[1.0625rem] text-[var(--orfa-brand)]">
          ORFA 점수 {overallScore === null || overallScore === undefined ? '자료 없음' : `${overallScore}점`}
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {SOIL_INTERPRETATION_FIELDS.map((field) => {
          const metric = metrics[field.key]
          const interpretation = interpretSoilStatus(field, soil, metric)
          return (
            <div key={field.key} className="rounded-[var(--orfa-radius-panel)] bg-white border border-[var(--orfa-line)] p-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="text-[1.0625rem] font-semibold text-[var(--orfa-ink)]">{field.label}</p>
                  <p className="text-[1.0625rem] text-[var(--orfa-faint)]">적정 범위: {metric ? soilRangeText(metric) : '–'}</p>
                </div>
                <span className={`shrink-0 whitespace-nowrap rounded-[var(--orfa-radius-control)] px-2 py-0.5 text-[1.0625rem] ${interpretation.tone}`}>{interpretation.statusLabel}</span>
              </div>
              <p className="mt-2 text-[1.25rem] font-semibold text-[var(--orfa-ink)]">{interpretation.valueLabel}</p>
              <p className="mt-2 text-[1.0625rem] leading-5 text-[var(--orfa-text-soft)]">{interpretation.advice}</p>
            </div>
          )
        })}
      </div>

    </div>
  )
}
