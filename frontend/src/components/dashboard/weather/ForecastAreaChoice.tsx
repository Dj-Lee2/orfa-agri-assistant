import type { WeatherForecastArea } from '../../../types/dashboard'
import { Action, Callout } from '../../system'

export default function ForecastAreaChoice({
  regionName,
  areas,
  onChoose,
}: {
  regionName: string
  areas: WeatherForecastArea[]
  onChoose: (value: string) => void
}) {
  return (
    <Callout
      tone="info"
      role="status"
      title="예보 기준 위치를 골라주세요"
      action={areas.map((area) => (
        <Action key={area.value} size="lg" onClick={() => onChoose(area.value)}>{area.label}</Action>
      ))}
    >
      {regionName}은 여러 기상 예보구역에 걸쳐 있습니다. 농장이 속한 행정동이나 가장 가까운 지역을 고르면 해당 구역 예보를 보여드립니다.
    </Callout>
  )
}
