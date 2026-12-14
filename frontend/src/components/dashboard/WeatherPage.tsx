import { useEffect } from 'react'
import WeatherPanel from './WeatherPanel'

/** 기상 조회 — 화면 이름은 맨 위 머리 줄이 보여 주고, 본문은 농장 이름부터 시작한다. */
export default function WeatherPage() {
  useEffect(() => {
    const previousTitle = document.title
    document.title = '기상 조회 · ORFA'
    return () => {
      document.title = previousTitle
    }
  }, [])

  return (
    <div className="h-full min-h-0">
      <h1 className="sr-only">기상 조회</h1>
      <WeatherPanel />
    </div>
  )
}
