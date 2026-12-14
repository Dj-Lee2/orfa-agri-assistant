import { describe, expect, it } from 'vitest'
import {
  cropBaseName, diaryForParcel, dotDate, shortDate, listParcels, matchPriceItems, parcelHref, priceNamesFor, priceSummary,
  readParcelCrops, writeParcelCrop, PARCEL_CROPS_KEY,
} from '../src/lib/parcel-dashboard'
import type { Farm } from '../src/lib/farm-store'
import type { FarmDiaryRecord } from '../src/lib/diary-records'

const farm = (id: string, name: string, lots: string[]): Farm => ({
  id, name, label: `경기도 가평군 설악면 ${name}`, weather: null, soil: { code: '4182031023', label: name }, lots, resolved: true,
})

function memoryStorage() {
  const map = new Map<string, string>()
  return { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => void map.set(k, v), map }
}

describe('필지 대시보드 계산', () => {
  it('농장마다 담은 지번을 한 줄씩 편다', () => {
    const rows = listParcels([farm('f1', '회곡리', ['576', '산 12']), farm('f2', '대성리', [])])
    expect(rows.map((r) => r.label)).toEqual(['회곡리 576', '회곡리 산 12'])
    expect(rows[1].key).toBe('f1|산 12')
    expect(parcelHref('f1', '산 12')).toBe('/farm/f1/%EC%82%B0%2012')
  })

  it('필지별 작물을 저장하고 깨진 값은 버린다', () => {
    const storage = memoryStorage()
    writeParcelCrop('f1|576', { code: '00021', name: '마늘', category: '인경채류', price: null }, storage)
    storage.map.set(PARCEL_CROPS_KEY, JSON.stringify({ ...JSON.parse(storage.map.get(PARCEL_CROPS_KEY)!), bad: { name: '' } }))
    expect(Object.keys(readParcelCrops(storage))).toEqual(['f1|576'])
    writeParcelCrop('f1|576', null, storage)
    expect(readParcelCrops(storage)).toEqual({})
  })

  it('흙토람 작물 이름을 KAMIS 품목으로 잇는다', () => {
    expect(cropBaseName('양파(봄재배, 화산회토)')).toBe('양파')
    expect(priceNamesFor('고추(노지)')).toEqual(['붉은고추', '풋고추', '건고추'])
    expect(priceNamesFor('벼(일반답)')).toEqual(['쌀'])
    const items = [{ name: '풋고추', rank: '상품' }, { name: '붉은고추', rank: '중품' }, { name: '붉은고추', rank: '상품' }, { name: '사과', rank: '상품' }]
    expect(matchPriceItems('고추(노지)', items)).toEqual([{ name: '붉은고추', rank: '상품' }, { name: '붉은고추', rank: '중품' }, { name: '풋고추', rank: '상품' }])
    expect(matchPriceItems('마늘(화산회토)', [{ name: '깐마늘(국산)' }])).toHaveLength(1)
  })

  it('시세 요약은 마지막 값과 7일 이상 앞선 값을 견준다', () => {
    const s = priceSummary([
      { date: '2026-11-01', price: 1000 }, { date: '2026-11-02', price: 1100 }, { date: '2026-11-09', price: 1210 }, { date: '2026-11-05', price: 0 },
    ])
    expect(s).toMatchObject({ latest: 1210, latestDate: '2026-11-09', base: 1100, baseDate: '2026-11-02', changePct: 10 })
    expect(priceSummary([{ date: '2026-11-09', price: 500 }])?.changePct).toBeNull()
    expect(priceSummary([])).toBeNull()
  })

  it('기상청·흙토람 날짜(YYYYMMDD)도 읽는다', () => {
    expect(shortDate('20261109')).toBe('11/9(월)')
    expect(shortDate('2026-11-09')).toBe('11/9(월)')
    expect(dotDate('20230504')).toBe('2023.5.4')
  })

  it('일지는 필지 이름이 든 기록만, 최근 날짜 먼저', () => {
    const rec = (id: string, workDate: string, fieldRegion: string) => ({ id, workDate, fieldRegion, crop: '마늘', workType: '관수', workContent: 'x', materials: '', weatherNote: '', memo: '', photoMemo: '', createdAt: workDate, updatedAt: workDate }) as FarmDiaryRecord
    const out = diaryForParcel([rec('a', '2026-11-01', '회곡리 576'), rec('b', '2026-11-05', '회곡리576 윗밭'), rec('c', '2026-11-07', '회곡리 577')], '회곡리 576')
    expect(out.map((r) => r.id)).toEqual(['b', 'a'])
  })
})
