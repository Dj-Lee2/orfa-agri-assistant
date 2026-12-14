import { describe, expect, test, vi } from 'vitest'

import {
  buildScienceOnSearchUrl,
  fetchScienceOnDetail,
  normalizeScienceOnDetailResponse,
  normalizeScienceOnField,
  normalizeScienceOnLimit,
  normalizeScienceOnMaterialType,
  normalizeScienceOnPage,
  normalizeScienceOnSearchResponse,
  normalizeScienceOnSort,
  normalizeScienceOnYear,
  safeScienceOnDetailUrl,
  safeScienceOnOpenUrl,
  safeScienceOnSourceUrl,
  scienceOnErrorMessageForStatus,
  SCIENCEON_AUTH_REFRESH_MESSAGE,
  SCIENCEON_DETAIL_EXPIRED_MESSAGE,
  SCIENCEON_MAX_PAGE,
  SCIENCEON_QUERY_MAX_LENGTH,
  SCIENCEON_RATE_LIMIT_MESSAGE,
  SCIENCEON_SEARCH_ERROR_MESSAGE,
} from '../src/api/scienceon.ts'

describe('ScienceON 검색 클라이언트', () => {
  test('same-origin 검색 URL만 만들고 입력 범위를 제한한다', () => {
    const url = buildScienceOnSearchUrl({
      q: ' 토양 유기물 ',
      material_type: 'article',
      field: 'publisher',
      year_from: '2020',
      year_to: '2026',
      sort: 'latest',
      page: 0,
      limit: 50,
    })
    const [path, query] = url.split('?')
    const sp = new URLSearchParams(query)

    expect(path).toBe('/api/scienceon/search')
    expect(sp.get('q')).toBe('토양 유기물')
    expect(sp.get('material_type')).toBe('article')
    expect(sp.get('field')).toBe('publisher')
    expect(sp.get('year_from')).toBe('2020')
    expect(sp.get('year_to')).toBe('2026')
    expect(sp.get('sort')).toBe('latest')
    expect(sp.get('page')).toBe('1')
    expect(sp.get('limit')).toBe('20')
    expect(url).not.toContain('openapicall')
    expect(url).not.toContain('apigateway')
  })

  test('검색 필드, 페이지, 표시 건수를 public contract 범위로 정규화한다', () => {
    expect(normalizeScienceOnMaterialType('report')).toBe('report')
    expect(normalizeScienceOnMaterialType('raw')).toBe('article')
    expect(normalizeScienceOnField('keyword', 'article')).toBe('keyword')
    expect(normalizeScienceOnField('doi', 'article')).toBe('doi')
    expect(normalizeScienceOnField('doi', 'report')).toBe('all')
    expect(normalizeScienceOnField('raw', 'article')).toBe('all')
    expect(normalizeScienceOnSort('journal', 'article')).toBe('journal')
    expect(normalizeScienceOnSort('author', 'report')).toBe('author')
    expect(normalizeScienceOnSort('journal', 'report')).toBe('relevance')
    expect(normalizeScienceOnYear('2026')).toBe(2026)
    expect(normalizeScienceOnYear('1800')).toBe(1900)
    expect(normalizeScienceOnYear('')).toBeNull()
    expect(normalizeScienceOnPage(101)).toBe(SCIENCEON_MAX_PAGE)
    expect(normalizeScienceOnPage(-4)).toBe(1)
    expect(normalizeScienceOnLimit(0)).toBe(1)
    expect(normalizeScienceOnLimit(21)).toBe(20)
  })

  test('보고서 계약과 검색어 길이 경계를 URL에 반영한다', () => {
    const url = buildScienceOnSearchUrl({
      q: '토양 관리',
      material_type: 'report',
      field: 'publisher',
      sort: 'author',
      page: 1,
    })
    const sp = new URLSearchParams(url.split('?')[1])

    expect(sp.get('material_type')).toBe('report')
    expect(sp.get('sort')).toBe('author')
    expect(() => buildScienceOnSearchUrl({ q: '가'.repeat(SCIENCEON_QUERY_MAX_LENGTH + 1) })).toThrow(/100/)
  })

  test('응답에서 공개 허용 필드만 남기고 안전하지 않은 상세 링크를 비운다', () => {
    const response = normalizeScienceOnSearchResponse({
      status: 'ok',
      material_type: 'article',
      query: '벼',
      page: 2,
      limit: 10,
      total_count: 21,
      facets: {
        scope: 'page',
        document_types: [
          { value: 'domestic_article', count: 1 },
          { value: 'DBCode:JAKO', count: 99 },
        ],
        published_years: [{ value: '2025', count: 1 }, { value: 'not-a-year', count: 4 }],
        sources: [{ value: '유기농업연구', count: 1 }],
      },
      parameterData: 'redacted-by-backend',
      items: [
        {
          document_type: 'domestic_article',
          title: '유기농 벼 재배지 토양 특성',
          authors: '김연구; 이토양',
          journal: '유기농업연구',
          publisher: '한국유기농업학회',
          published_year: '2025',
          published_date: '2025-03',
          pages: '301-310',
          doi: '10.1234/orfa.2025.1',
          keywords: '토양; 유기물',
          abstract: '유기농 벼 재배지의 토양 특성을 비교했다.',
          source_url: 'https://scienceon.kisti.re.kr/srch/selectPORSrchArticle.do?dbt=JAKO',
          source_open_url: '/api/scienceon/open/0123456789abcdef0123456789abcdef',
          detail_url: '/api/scienceon/detail/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
          fulltext_url: 'https://scienceon.kisti.re.kr/fulltext?id=1',
          fulltext_open_url: '/api/scienceon/open/fedcba9876543210fedcba9876543210',
          CN: 'hidden',
        },
        {
          title: '시설재배지 염류 관리',
          source_url: 'https://scienceon.kisti.re.kr/detail?cn=JAKO2025',
          source_open_url: '/api/scienceon/open/not-a-token',
        },
        {
          authors: '제목 없는 항목',
        },
      ],
    }, { q: '벼', field: 'all', page: 2, limit: 10 })

    expect(response.status).toBe('ok')
    expect(response.material_type).toBe('article')
    expect(response.items).toHaveLength(2)
    expect(Object.keys(response.items[0]).sort()).toEqual([
      'abstract',
      'authors',
      'detail_url',
      'document_type',
      'doi',
      'fulltext_open_url',
      'fulltext_url',
      'journal',
      'keywords',
      'material_type',
      'pages',
      'published_date',
      'published_year',
      'publisher',
      'source_open_url',
      'source_url',
      'title',
    ])
    expect(response.items[0].document_type).toBe('domestic_article')
    expect(response.items[1].document_type).toBe('other')
    expect(response.facets).toEqual({
      scope: 'page',
      document_types: [{ value: 'domestic_article', count: 1 }],
      published_years: [{ value: '2025', count: 1 }],
      sources: [{ value: '유기농업연구', count: 1 }],
    })
    expect(response.items[0].source_url).toBe('')
    expect(response.items[0].source_open_url).toBe('/api/scienceon/open/0123456789abcdef0123456789abcdef')
    expect(response.items[0].fulltext_url).toBe('')
    expect(response.items[0].fulltext_open_url).toBe('/api/scienceon/open/fedcba9876543210fedcba9876543210')
    expect(response.items[1].source_url).toBe('')
    expect(response.items[1].source_open_url).toBe('')
  })

  test('provider 실패 응답은 내부 세부 메시지 대신 사용자용 문구로 수렴한다', () => {
    const response = normalizeScienceOnSearchResponse({
      status: 'error',
      message: 'E5001 provider detail',
    }, { q: '퇴비', page: 3, limit: 10 })

    expect(response.status).toBe('error')
    expect(response.message).toBe(SCIENCEON_SEARCH_ERROR_MESSAGE)
    expect(response.page).toBe(3)
    expect(response.items).toEqual([])
    expect(scienceOnErrorMessageForStatus(429)).toBe(SCIENCEON_RATE_LIMIT_MESSAGE)
    expect(scienceOnErrorMessageForStatus(404)).toBe(SCIENCEON_DETAIL_EXPIRED_MESSAGE)
    expect(scienceOnErrorMessageForStatus(503)).toBe(SCIENCEON_AUTH_REFRESH_MESSAGE)
    expect(scienceOnErrorMessageForStatus(502)).toBe(SCIENCEON_SEARCH_ERROR_MESSAGE)
  })

  test('lazy browse 응답에서도 내부 문헌번호와 안전하지 않은 링크를 제거한다', () => {
    const response = normalizeScienceOnDetailResponse({
      status: 'ok',
      material_type: 'article',
      document_type: 'domestic_article',
      title: '논문 상세',
      authors: '김연구',
      affiliation: '국립농업과학원',
      journal: '한국토양비료학회지',
      publisher: '한국토양비료학회',
      issn: '1234-5678',
      isbn: '',
      volume: '59',
      issue: '4',
      pages: '301-310',
      published_year: '2026',
      published_date: '20261201',
      doi: '10.1234/example',
      keywords: '토양',
      abstract: '상세 초록',
      source_url: 'https://scienceon.kisti.re.kr/detail?id=1',
      source_open_url: '',
      fulltext_url: '',
      fulltext_open_url: '',
      related_documents: {
        total_count: 2,
        truncated: false,
        items: [
          {
            title: '관련 논문', authors: '이관련', journal: '토양연구', published_year: '2025',
            volume: '12', issue: '2', pages: '1-9', doi: '10.1234/related',
            source_url: 'https://scienceon.kisti.re.kr/detail?id=2',
            source_open_url: '/api/scienceon/open/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
            fulltext_url: 'https://example.org/unsafe', fulltext_open_url: '', CN: 'hidden-related',
          },
          { authors: '제목 없음' },
        ],
      },
      citing_documents: { total_count: 0, truncated: false, items: [] },
      reference_documents: { total_count: 0, truncated: false, items: [] },
      CN: 'hidden',
    })

    expect(response?.title).toBe('논문 상세')
    expect(response?.document_type).toBe('domestic_article')
    expect(response?.affiliation).toBe('국립농업과학원')
    expect(response?.related_documents.total_count).toBe(2)
    expect(response?.related_documents.items).toHaveLength(1)
    expect(response?.related_documents.truncated).toBe(true)
    expect(response?.source_url).toBe('')
    expect(response?.related_documents.items[0].source_url).toBe('')
    expect(response?.related_documents.items[0].source_open_url).toBe('/api/scienceon/open/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
    expect(response?.related_documents.items[0].fulltext_url).toBe('')
    expect(response && 'CN' in response).toBe(false)
    expect(response?.related_documents.items[0] && 'CN' in response.related_documents.items[0]).toBe(false)

    const dirtyIdentifiers = normalizeScienceOnDetailResponse({
      status: 'ok', material_type: 'article', title: '식별자 정리', issn: ';;', isbn: ' ; | ',
    })
    expect(dirtyIdentifiers?.issn).toBe('')
    expect(dirtyIdentifiers?.isbn).toBe('')
  })

  test('lazy detail 429의 Retry-After를 오류 계약에 보존한다', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ status: 'error' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '43' },
      }),
    )

    try {
      await expect(
        fetchScienceOnDetail('/api/scienceon/detail/0123456789abcdef0123456789abcdef'),
      ).rejects.toMatchObject({
        status: 429,
        retryAfterSeconds: 43,
        message: SCIENCEON_RATE_LIMIT_MESSAGE,
      })
    } finally {
      fetchSpy.mockRestore()
    }
  })

  test('상세 링크는 HTTPS ScienceON/KISTI 계열만 허용한다', () => {
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr/detail')).toContain('scienceon.kisti.re.kr')
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr/detail?id=1')).toBe('')
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr/JAKO202600000000001')).toBe('')
    expect(safeScienceOnSourceUrl('http://scienceon.kisti.re.kr/detail?id=1')).toBe('')
    expect(safeScienceOnSourceUrl('https://example.org/detail?id=1')).toBe('')
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr/detail?token=x')).toBe('')
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr/detail?session_id=x')).toBe('')
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr:8443/detail?id=1')).toBe('')
    expect(safeScienceOnSourceUrl('https://user@scienceon.kisti.re.kr/detail?id=1')).toBe('')
    expect(safeScienceOnSourceUrl('https://scienceon.kisti.re.kr/detail?id=1#token=x')).toBe('')
    expect(safeScienceOnSourceUrl('not a url')).toBe('')
    expect(safeScienceOnOpenUrl('/api/scienceon/open/0123456789abcdef0123456789abcdef')).toBe('/api/scienceon/open/0123456789abcdef0123456789abcdef')
    expect(safeScienceOnOpenUrl('/api/scienceon/open/not-a-token')).toBe('')
    expect(safeScienceOnOpenUrl('https://scienceon.kisti.re.kr/detail?id=1')).toBe('')
    expect(safeScienceOnDetailUrl('/api/scienceon/detail/0123456789abcdef0123456789abcdef')).toBe('/api/scienceon/detail/0123456789abcdef0123456789abcdef')
    expect(safeScienceOnDetailUrl('/api/scienceon/detail/not-a-token')).toBe('')
  })
})
