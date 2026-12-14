import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import {
  bookTitle, countByFilter, cropSummaries, eitherItems, permittedItems, searchCrops, searchPairs, sourceHref, statusLabel, statusSentence,
  type ControlData,
} from '../src/lib/pest-control'

const data = JSON.parse(readFileSync(new URL('../public/kg/pest-control.json', import.meta.url), 'utf8')) as ControlData

describe('유기 방제 수단 자료', () => {
  test('짝마다 작물·병해충·구분이 있고, 수단이 있다는 짝에는 수단과 출처가 있다', () => {
    expect(data.pairs.length).toBeGreaterThan(2000)
    for (const pair of data.pairs) {
      expect(pair.crop && pair.pest).toBeTruthy()
      if (pair.cls === 'covered' || pair.cls === 'recheck') {
        expect(pair.ms.length, `${pair.crop} ${pair.pest}`).toBeGreaterThan(0)
        for (const measure of pair.ms) expect(measure.s.length, `${pair.crop} ${pair.pest} ${measure.m}`).toBeGreaterThan(0)
      }
      // 무리 수준 수단만·일반 권고만이라고 한 짝도 보여 줄 수단이 있어야 한다
      if (pair.cls === 'group' || pair.cls === 'generic') expect(pair.ms.length, `${pair.crop} ${pair.pest}`).toBeGreaterThan(0)
      if (pair.cls === 'crop_gap' || pair.cls === 'full_gap') expect(pair.ms).toEqual([])
    }
  })

  test('문헌의 근거 문장·조각 번호는 싣지 않는다', () => {
    const raw = JSON.stringify(data)
    expect(raw).not.toContain('"evidence"')
    expect(raw).not.toContain('chunk_id')
  })

  test('허용물질 항목은 별표 1 목록(45종) 안의 번호이고, 번호마다 이름이 있다', () => {
    const measures = [...data.pairs.flatMap((pair) => pair.ms), ...Object.values(data.elsewhere).flat()]
    const used = new Set(measures.flatMap((measure) => measure.p ?? []))
    expect(used.size).toBeGreaterThan(20)
    for (const no of used) {
      expect(no >= 1 && no <= 45, String(no)).toBe(true)
      expect(data.permitted[String(no)]?.[0], String(no)).toBeTruthy()
    }
    for (const measure of measures) expect((measure.p ?? []).length, measure.m).toBeLessThanOrEqual(3)
  })

  test('식물 이름만 적힌 수단은 21번 또는 43번, 그 밖에 정하지 못한 물질에는 항목을 붙이지 않는다', () => {
    const measures = [...data.pairs.flatMap((pair) => pair.ms), ...Object.values(data.elsewhere).flat()]
    // 추출물인지 심는 식물인지 이름으로 알 수 없는 것
    for (const name of ['황련', '고삼', '마늘', '메리골드']) {
      const rows = measures.filter((row) => row.m === name)
      expect(rows.length, name).toBeGreaterThan(0)
      for (const measure of rows) {
        expect(measure.p, name).toBeUndefined()
        expect(measure.q, name).toEqual([21, 43])
      }
    }
    // 정유·가공식품, 추출물이면 21번이 아닌 식물(님·제충국)
    for (const name of ['시트로넬라 오일', '마요네즈', '님나무', '제충국']) {
      for (const measure of measures.filter((row) => row.m === name)) {
        expect(measure.p, name).toBeUndefined()
        expect(measure.q, name).toBeUndefined()
      }
    }
    for (const measure of measures) {
      expect(Boolean(measure.p) && Boolean(measure.q), measure.m).toBe(false)
      if (measure.q) expect(measure.q, measure.m).toEqual([21, 43])
      expect(Object.keys(measure).every((key) => ['m', 'b', 'p', 'q', 'u', 's', 'crop'].includes(key)), measure.m).toBe(true)
    }
    expect(data.permitted['21']?.[0] && data.permitted['43']?.[0]).toBeTruthy()
    expect(measures.find((row) => row.m === '난황유')?.p).toEqual([15])
    expect(measures.find((row) => row.m === '고삼 추출물')?.p).toEqual([21])
  })

  test('태도 재판정에서 권장이 아니라고 나온 수단은 싣지 않는다', () => {
    const of = (crop: string, pest: string) => data.pairs.find((pair) => pair.crop === crop && pair.pest === pest)
    // 문헌이 '효과가 그리 높지 않아 다른 자재와 혼용'이라고 적은 유화제
    expect(of('참외', '응애')?.ms.some((measure) => measure.m === '유화제')).toBe(false)
    expect(of('참외', '응애')?.cls).toBe('recheck')
    // 권장 수단이 모두 빠진 짝: 원문에서 다시 찾아 수단이 있으면 그 수단으로, 없으면 공백으로
    expect(of('가지', '차응애')?.cls).toBe('crop_gap')
    expect(of('당근', '뿌리썩음병')?.cls).toBe('recheck')
    expect(of('당근', '뿌리썩음병')?.ms.length).toBeGreaterThan(0)
  })

  test('묶음 수단 이름에 괄호 속 예시를 달지 않는다', () => {
    const names = new Set([...data.pairs.flatMap((pair) => pair.ms), ...Object.values(data.elsewhere).flat()].map((measure) => measure.m))
    for (const name of ['유인 트랩(페로몬·유아등)', '물리적 차단(부직포·터널)', '포장 위생(잔재물·잡초 제거)']) expect(names.has(name), name).toBe(false)
    expect(names.has('유인 트랩')).toBe(true)
  })
})

describe('찾기·세기', () => {
  const crops = cropSummaries(data.pairs)

  test('작물은 짝이 많은 순, 작물별 수의 합은 전체 짝 수', () => {
    expect(crops[0].pairs).toBeGreaterThanOrEqual(crops[1].pairs)
    expect(crops.reduce((sum, row) => sum + row.pairs, 0)).toBe(data.pairs.length)
    expect(searchCrops(crops, '고추').map((row) => row.crop)).toContain('고추')
    expect(searchCrops(crops, '').length).toBe(crops.length)
  })

  test('작물을 고르면 그 작물만, 검색어는 병해충 이름으로 거른다', () => {
    const pepper = searchPairs(data.pairs, '', '고추')
    expect(pepper.length).toBeGreaterThan(20)
    expect(pepper.every((pair) => pair.crop === '고추')).toBe(true)
    const hit = searchPairs(data.pairs, '탄저', '고추')
    expect(hit.map((pair) => pair.pest)).toContain('탄저병')
    expect(hit.every((pair) => pair.pest.includes('탄저'))).toBe(true)
  })

  test("작물을 고르지 않으면 '고추 탄저병'처럼 낱말마다 작물이나 병해충 이름에서 찾는다", () => {
    const hit = searchPairs(data.pairs, '고추 탄저병', null)
    expect(hit.some((pair) => pair.crop === '고추' && pair.pest === '탄저병')).toBe(true)
    expect(searchPairs(data.pairs, '탄저병', null).length).toBeGreaterThan(hit.length)
  })

  test('구분별 수의 합은 전체', () => {
    const counts = countByFilter(data.pairs)
    expect(counts.has + counts.general + counts.none).toBe(counts.all)
  })
})

describe('표시', () => {
  const find = (crop: string, pest: string) => data.pairs.find((pair) => pair.crop === crop && pair.pest === pest)!

  test('수단 있는 짝은 수단 수, 없는 짝은 문헌에 없음', () => {
    const covered = find('고추', '탄저병')
    expect(statusLabel(covered)).toBe(`수단 ${covered.ms.length}`)
    expect(statusSentence(covered)).toContain('권장한 방제 수단')
    const gap = data.pairs.find((pair) => pair.cls === 'crop_gap')!
    expect(statusLabel(gap)).toBe('문헌에 없음')
    expect(statusSentence(gap)).toBe(`유기 문헌에 ${gap.crop} 대상 방제 수단 없음`)
  })

  test('허용물질 항목은 번호·이름·조건으로 풀고, 자료에 없는 번호는 건너뛴다', () => {
    const permitted = { '15': ['동ㆍ식물성 오일', '천연유화제로 제조할 경우만'] as [string, string], '5': ['님(Neem) 추출물', ''] as [string, string] }
    expect(permittedItems({ m: '난황유 + 님 오일', p: [15, 5, 99], s: [] }, permitted)).toEqual([
      { no: 15, name: '동ㆍ식물성 오일', condition: '천연유화제로 제조할 경우만' },
      { no: 5, name: '님(Neem) 추출물', condition: '' },
    ])
    expect(permittedItems({ m: '멀칭·피복', s: [] }, permitted)).toEqual([])
  })

  test('갈리는 항목은 둘 다 자료에 있을 때만 돌려준다', () => {
    const permitted = { '21': ['천연식물(약초 등)에서 추출한 제재(담배 제외)', ''] as [string, string], '43': ['허브식물 및 기피식물', '생태계 교란종이 아닐 것'] as [string, string] }
    expect(eitherItems({ m: '고삼', q: [21, 43], s: [] }, permitted).map((item) => item.no)).toEqual([21, 43])
    expect(eitherItems({ m: '고삼', q: [21, 43], s: [] }, { '21': permitted['21'] })).toEqual([])
    expect(eitherItems({ m: '난황유', p: [15], s: [] }, permitted)).toEqual([])
  })

  test('책 이름은 확장자를 떼고 연도를 괄호로, 원문 링크는 그 쪽으로', () => {
    expect(bookTitle('(고추)유기재배 매뉴얼_2009.PDF')).toBe('(고추)유기재배 매뉴얼 (2009)')
    expect(bookTitle('2023 마늘 유기재배 매뉴얼 웹용.pdf')).toBe('2023 마늘 유기재배 매뉴얼')
    expect(sourceHref(['배 유기재배 매뉴얼_2015.PDF', 46])).toBe(`/api/pdf/${encodeURIComponent('배 유기재배 매뉴얼_2015.PDF')}#page=46`)
  })
})
