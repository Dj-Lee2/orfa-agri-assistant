import { describe, expect, test } from 'vitest'

import {
  scienceOnBibTeX,
  scienceOnExportFilename,
  scienceOnPlainCitation,
  scienceOnRis,
} from '@/lib/scienceon-citation'
import type { ScienceOnDetail } from '@/types/scienceon'

const emptyLinks = { total_count: 0, truncated: false, items: [] }

function detail(overrides: Partial<ScienceOnDetail> = {}): ScienceOnDetail {
  return {
    status: 'ok',
    material_type: 'article',
    title: '유기농 논 토양의 {탄소} 관리',
    authors: '김연구; 이토양',
    affiliation: '국립농업과학원',
    journal: '한국토양비료학회지',
    publisher: '한국토양비료학회',
    issn: '1234-5678',
    isbn: '',
    volume: '59',
    issue: '4',
    pages: '301-310',
    published_year: '2026',
    published_date: '20260801',
    doi: '10.1234/orfa.2026.1',
    keywords: '토양; 유기물',
    abstract: '첫째 줄\n둘째 줄',
    source_url: 'https://scienceon.kisti.re.kr/detail?id=1',
    source_open_url: '',
    fulltext_url: '',
    fulltext_open_url: '',
    related_documents: emptyLinks,
    citing_documents: emptyLinks,
    reference_documents: emptyLinks,
    ...overrides,
  }
}

describe('ScienceON 서지 내보내기', () => {
  test('RIS는 논문 핵심 필드를 표준 태그와 CRLF로 생성한다', () => {
    const output = scienceOnRis(detail())

    expect(output).toContain('TY  - JOUR\r\n')
    expect(output).toContain('TI  - 유기농 논 토양의 {탄소} 관리\r\n')
    expect(output).toContain('AU  - 김연구\r\nAU  - 이토양\r\n')
    expect(output).toContain('SP  - 301\r\nEP  - 310\r\n')
    expect(output).toContain('DO  - 10.1234/orfa.2026.1\r\n')
    expect(output.endsWith('ER  - \r\n')).toBe(true)
  })

  test('BibTeX는 자료 유형을 구분하고 특수문자와 줄바꿈을 이스케이프한다', () => {
    const article = scienceOnBibTeX(detail())
    const report = scienceOnBibTeX(detail({
      material_type: 'report',
      journal: '',
      title: '농업 연구보고서 "최종"',
      doi: '',
    }))

    expect(article.startsWith('@article{scienceon')).toBe(true)
    expect(article).toContain('author = {김연구 and 이토양}')
    expect(article).toContain('title = {유기농 논 토양의 \\{탄소\\} 관리}')
    expect(article).not.toContain('\n둘째 줄')
    expect(report.startsWith('@techreport{scienceon')).toBe(true)
    expect(report).toContain('institution = {한국토양비료학회}')
  })

  test('일반 인용문과 파일명은 읽기 쉽고 파일시스템 안전하다', () => {
    const record = detail()

    expect(scienceOnPlainCitation(record)).toBe(
      '김연구, 이토양 (2026). 유기농 논 토양의 {탄소} 관리. 한국토양비료학회지, 59(4), 301-310. https://doi.org/10.1234/orfa.2026.1',
    )
    expect(scienceOnExportFilename(record, 'ris')).toMatch(/^유기농-논-토양의-탄소-관리\.ris$/)
    expect(scienceOnExportFilename(detail({ title: '../../비료\\처방:*?' }), 'bib')).toBe('비료-처방.bib')
  })
})
