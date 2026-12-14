import type { AgriWeatherRecent } from '../../../types/dashboard'
import { agriFacts } from '../../../lib/weather-display'

const DAY_NAMES = ['일', '월', '화', '수', '목', '금', '토']

function shortDate(iso: string) {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`)
  return `${d.getMonth() + 1}/${d.getDate()}(${DAY_NAMES[d.getDay()]})`
}

/**
 * 지난 7일 실제 관측 — 농진청 농업기상 관측지점(시군구 안). 예보가 아니라 '이미 내린 비·지금 흙 상태'라
 * 관수·작업 판단의 바탕이 된다. 보조 구역 안에 놓이므로 카드 테두리 없이 숫자와 비 막대만.
 */
export default function AgriObservation({ agri }: { agri?: AgriWeatherRecent | null }) {
  if (!agri) return <p className="text-body text-muted-foreground">이 지역은 가까운 농업기상 관측지점 자료가 없습니다.</p>
  const facts = agriFacts(agri)
  const days = agri.days.slice(-7)
  const maxRain = Math.max(1, ...days.map((day) => day.rain ?? 0))
  return (
    <div>
      <dl className="grid grid-cols-4 gap-x-6 gap-y-3 max-md:grid-cols-2">
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt className="text-label text-muted-foreground">{fact.label}</dt>
            <dd className="text-subheading text-foreground tabular-nums">{fact.value}<span className="ml-0.5 text-label font-normal text-muted-foreground">{fact.unit}</span></dd>
            {fact.hint ? <dd className="text-label font-normal text-muted-foreground">{fact.hint}</dd> : null}
          </div>
        ))}
      </dl>
      <ul className="mt-4 grid grid-cols-7 gap-1" aria-label="지난 7일 일별 강수와 기온">
        {days.map((day) => {
          const rain = day.rain ?? 0
          return (
            <li key={day.date} className="flex min-w-0 flex-col items-center text-center">
              <span className="text-label font-normal text-muted-foreground">{shortDate(day.date)}</span>
              <span className="mt-2 flex h-12 w-full items-end justify-center" aria-hidden="true">
                <span className={rain > 0 ? 'w-3 rounded-t-[3px] bg-rain-soft' : 'w-3 rounded-t-[3px] bg-border'} style={{ height: `${rain > 0 ? Math.max(3, (rain / maxRain) * 48) : 1}px` }} />
              </span>
              <span className="mt-1 text-label font-normal tabular-nums text-foreground">{rain > 0 ? `${Math.round(rain * 10) / 10}mm` : '–'}</span>
              <span className="text-label font-normal tabular-nums text-muted-foreground max-sm:hidden">
                {day.tmin != null && day.tmax != null ? `${Math.round(day.tmin)}~${Math.round(day.tmax)}°` : ''}
              </span>
            </li>
          )
        })}
      </ul>
      <p className="mt-2 text-label font-normal text-muted-foreground">농업기상 {agri.station} 관측지점 · 어제까지</p>
    </div>
  )
}
