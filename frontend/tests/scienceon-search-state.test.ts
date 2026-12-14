import { describe, expect, test } from 'vitest'

import {
  parseScienceOnSearchState,
  scienceOnSearchPath,
} from '../src/lib/scienceon-search-state.ts'

describe('ScienceON 공유 검색 URL', () => {
  test('공개 검색 조건을 정규화해 복원한다', () => {
    expect(parseScienceOnSearchState(
      '?q=%20%ED%86%A0%EC%96%91%20%EC%9C%A0%EA%B8%B0%EB%AC%BC%20&type=report&field=publisher&year_from=2020&year_to=2026&sort=author&page=3',
    )).toEqual({
      q: '토양 유기물',
      material_type: 'report',
      field: 'publisher',
      year_from: 2020,
      year_to: 2026,
      sort: 'author',
      page: 3,
    })
  })

  test('잘못된 enum과 페이지는 안전한 기본값으로 제한하고 역전 연도·과도한 검색어는 거부한다', () => {
    expect(parseScienceOnSearchState('?q=%EB%B2%BC&type=private&field=doi&sort=author&page=999')).toEqual({
      q: '벼',
      material_type: 'article',
      field: 'doi',
      year_from: undefined,
      year_to: undefined,
      sort: 'relevance',
      page: 100,
    })
    expect(parseScienceOnSearchState('?q=%EB%B2%BC&year_from=2026&year_to=2020')).toBeNull()
    expect(parseScienceOnSearchState(`?q=${'가'.repeat(101)}`)).toBeNull()
    expect(parseScienceOnSearchState('?type=article')).toBeNull()
  })

  test('기본값은 생략하고 고정 순서의 공유 경로를 만든다', () => {
    expect(scienceOnSearchPath('/research', {
      q: ' 토양 유기물 ',
      material_type: 'article',
      field: 'title',
      year_from: 2020,
      year_to: undefined,
      sort: 'latest',
      page: 2,
    })).toBe('/research?q=%ED%86%A0%EC%96%91+%EC%9C%A0%EA%B8%B0%EB%AC%BC&field=title&year_from=2020&sort=latest&page=2')
  })
})
