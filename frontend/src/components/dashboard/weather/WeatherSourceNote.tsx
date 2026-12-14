import type { WeatherAll } from '../../../types/dashboard'
import {
  WEATHER_ADVISORY_RULE_NOTES,
  WEATHER_ADVISORY_RULE_VERSION,
  WEATHER_ADVISORY_SOURCES,
  splitAdvisorySources,
} from '../../../lib/weather-advisory-rules'
import { baseTimeLabel } from '../../../lib/weather-display'
import { SourceNote } from '../../system'

/** 출처 한 줄 — 기준시각 셋 + 기상청 링크. 판정 기준·참고 문헌은 펼쳐서. */
export default function WeatherSourceNote({ data }: { data: WeatherAll }) {
  const times = [
    ['실황', baseTimeLabel(data.now?.base_date, data.now?.base_time)],
    ['초단기', baseTimeLabel(data.hourly?.base_date, data.hourly?.base_time)],
    ['단기', baseTimeLabel(data.daily?.base_date, data.daily?.base_time)],
  ].filter(([, value]) => value)
  const delayed = [data.now?.status, data.hourly?.status, data.daily?.status].some((status) => status && status !== 'ok')
  return (
    <SourceNote
      details={(
        <div className="space-y-4">
          <ul className="space-y-2">
            {WEATHER_ADVISORY_RULE_NOTES.map((note) => (
              <li key={note.title}>
                <span className="font-medium text-foreground">{note.title}</span> — {note.summary}
              </li>
            ))}
          </ul>
          {(['domestic', 'foreign'] as const).map((group) => (
            <div key={group}>
              {group === 'foreign' ? <p className="mb-1 text-label text-muted-foreground">해외 참고 자료</p> : null}
              <ul className="space-y-1 text-label font-normal text-muted-foreground">
                {splitAdvisorySources(WEATHER_ADVISORY_SOURCES)[group].map((source) => (
                  <li key={source.id}>
                    <a className="text-foreground underline underline-offset-2" href={source.url} target="_blank" rel="noreferrer">{source.label}</a>
                  </li>
                ))}
              </ul>
            </div>
          ))}
          <p className="text-label font-normal text-muted-foreground">
            판정 규칙 {WEATHER_ADVISORY_RULE_VERSION}. 일반 농작업 보조 기준입니다 — 농약은 등록 약제 라벨을 우선하고, 생육단계·시설 여부·실제 토양수분·지역 농업기술센터 지도를 함께 확인하세요.
          </p>
        </div>
      )}
    >
      출처{' '}
      <a className="text-foreground underline underline-offset-2" href="https://www.weather.go.kr/w/weather/forecast/short-term.do" target="_blank" rel="noreferrer">기상청 단기예보</a>
      {times.length ? ` · ${times.map(([name, value]) => `${name} ${value}`).join(' · ')} 기준` : ''}
      {data.outlook ? ` · 기상청 중기예보 ${data.outlook.region}` : ''}
      {data.agri ? ` · 농촌진흥청 농업기상 ${data.agri.station}` : ''}
      {data.normals ? ` · 평년 ${data.normals.period} ${data.normals.station} 관측소` : ''}
      {delayed ? ' · 일부 자료가 늦게 들어오고 있습니다' : ''}
    </SourceNote>
  )
}
