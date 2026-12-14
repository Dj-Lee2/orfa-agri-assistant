import { useEffect, useMemo, useState } from 'react'
import { fetchSido, fetchSigungu } from '@/api/dashboard/address'
import type { AddressItem } from '@/types/dashboard'
import RegionListbox from '../RegionListbox'
import { cn } from '@/lib/utils'

// 작기 캘린더 지역 선택 — 시도·시군구 2단 (BRIEF D4). 읍면동은 그리지 않는다
// (같은 관측소로 수렴하는데 4단을 그리면 '우리 밭 전용값'이라는 오해만 키운다). 미선택이 기본값.
// 위젯은 기상 페이지에서 추출한 공용 RegionListbox 를 재사용한다.

export type CalendarRegionPick = { code: string; sido: string; sigungu: string }

// 시도/시군구 목록은 정적 자료 — 모듈 캐시로 메인·비교 선택기가 재조회 없이 공유한다.
let sidoCache: Promise<AddressItem[]> | null = null
const sigunguCache = new Map<string, Promise<AddressItem[]>>()

function loadSido(): Promise<AddressItem[]> {
  if (!sidoCache) sidoCache = fetchSido().then((r) => r.items)
  return sidoCache
}
function loadSigungu(sido: string): Promise<AddressItem[]> {
  let p = sigunguCache.get(sido)
  if (!p) {
    p = fetchSigungu(sido).then((r) => r.items)
    sigunguCache.set(sido, p)
  }
  return p
}

/** full_address "경기도 수원시 장안구" → "수원시 장안구" (시도 제거). 없으면 name. */
function sigunguLabel(item: AddressItem): string {
  if (item.full_address) {
    const parts = item.full_address.split(' ')
    return parts.length > 1 ? parts.slice(1).join(' ') : item.full_address
  }
  return item.name
}

export default function CalendarRegionSelect({
  sido,
  sigungu,
  onSido,
  onSigungu,
  idPrefix = 'cal-region',
  className,
}: {
  // 제어 상태(부모 소유): 선택된 시도명 · 시군구 표시 라벨('' = 미선택)
  sido: string
  sigungu: string
  onSido: (name: string) => void
  onSigungu: (pick: CalendarRegionPick) => void
  idPrefix?: string
  /** 'contents'를 주면 두 칸이 바깥 격자의 칸이 된다(작기 캘린더 입력 카드 한 줄) */
  className?: string
}) {
  const [sidoItems, setSidoItems] = useState<AddressItem[]>([])
  const [sigunguItems, setSigunguItems] = useState<AddressItem[]>([])

  useEffect(() => {
    let cancelled = false
    void loadSido().then((items) => {
      if (!cancelled) setSidoItems(items)
    })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!sido) {
      setSigunguItems([])
      return
    }
    let cancelled = false
    void loadSigungu(sido).then((items) => {
      if (!cancelled) setSigunguItems(items)
    })
    return () => {
      cancelled = true
    }
  }, [sido])

  const sidoNames = useMemo(() => sidoItems.map((i) => i.name), [sidoItems])
  const byLabel = useMemo(
    () => new Map(sigunguItems.map((i) => [sigunguLabel(i), i])),
    [sigunguItems],
  )
  const sigunguNames = useMemo(() => Array.from(byLabel.keys()), [byLabel])

  return (
    <div className={cn('grid gap-3 sm:grid-cols-2', className)}>
      <div className="min-w-0">
        <label className="orfa-weather-label" htmlFor={`${idPrefix}-sido`}>시도</label>
        <RegionListbox
          id={`${idPrefix}-sido`}
          value={sido}
          options={sidoNames}
          placeholder="시도 선택"
          onChange={onSido}
        />
      </div>
      <div className="min-w-0">
        <label className="orfa-weather-label" htmlFor={`${idPrefix}-sigungu`}>시군구</label>
        <RegionListbox
          id={`${idPrefix}-sigungu`}
          value={sigungu}
          options={sigunguNames}
          placeholder="시군구 선택"
          disabled={!sido || sigunguNames.length === 0}
          onChange={(label) => {
            const item = byLabel.get(label)
            const code = item?.region_cd ?? item?.code ?? ''
            if (code) onSigungu({ code, sido, sigungu: label })
          }}
        />
      </div>
    </div>
  )
}
