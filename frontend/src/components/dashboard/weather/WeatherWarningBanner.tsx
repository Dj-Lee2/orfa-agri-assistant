import type { WeatherWarnings } from '../../../types/dashboard'
import { warningApplicabilityGroups } from '../../../lib/weather-warning-contract'
import { Callout, StatusBadge } from '../../system'

/**
 * 기상특보 — 조회 지역에 발효 중(matched)인 특보를 우선 보여 주고,
 * 특보 문구만으로 지역 적용 여부를 확정할 수 없으면 확인 필요 상태를 숨기지 않는다.
 * 원천 장애(unavailable)나 확실한 특보 없음만 숨긴다.
 */
export default function WeatherWarningBanner({
  warnings,
  regionName,
}: {
  warnings: WeatherWarnings | null
  regionName: string
}) {
  if (!warnings || warnings.status !== 'ok') return null
  const { matched, unknown } = warningApplicabilityGroups(warnings)
  if (!matched.length && !unknown.length) return null
  const announced = warnings.announced_at ? ` · ${warnings.announced_at} 발표` : ''

  if (!matched.length) {
    return (
      <Callout tone="caution" title="특보 적용 구역 확인 필요">
        <p>
          <span className="font-medium text-foreground">{regionName}</span> 지역은 기상청 특보구역 문구만으로 적용 여부를 자동 판별하기 어렵습니다.
          야외 작업 전 최신 특보구역을 직접 확인해 주세요.
        </p>
        <p className="mt-1 text-label font-normal text-muted-foreground">확인 대상: {unknown.map((item) => item.title).join(', ')}{announced}</p>
      </Callout>
    )
  }

  const hasSevere = matched.some((item) => item.level === '경보')
  return (
    <Callout tone={hasSevere ? 'danger' : 'caution'} title="기상특보 발효 중">
      <div className="mb-2 flex flex-wrap gap-1.5">
        {matched.map((item) => (
          <StatusBadge key={item.title} tone={item.level === '경보' ? 'danger' : 'caution'}>{item.title}</StatusBadge>
        ))}
      </div>
      <p>
        <span className="font-medium text-foreground">{regionName}</span> 지역에 {matched.map((item) => item.title).join(', ')}가 발효 중입니다. 야외 작업 계획을 조정하고 아래 작업판단 카드를 확인하십시오.
      </p>
      <p className="mt-1 text-label font-normal text-muted-foreground">
        기상청 기상특보{announced}
        {matched.some((item) => item.matched_regions.length) ? (
          <> · 해당 특보구역: {matched.flatMap((item) => item.matched_regions).join(', ')}</>
        ) : null}
      </p>
      {unknown.length ? (
        <p className="mt-1 text-label font-normal text-caution">
          추가 확인 필요: {unknown.map((item) => item.title).join(', ')}의 세부 적용 구역은 직접 확인해 주세요.
        </p>
      ) : null}
    </Callout>
  )
}
