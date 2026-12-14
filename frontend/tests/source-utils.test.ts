import { test } from 'vitest'
import assert from 'node:assert/strict'

import { cleanSourceSnippet, getSourceActionLabel, getSourceDisplayTitle, getSourceUrl } from '../src/lib/source-utils.ts'
import type { SourceItem } from '../src/lib/chat-sources.ts'

const dataSource: SourceItem = {
  index: 1,
  filename: '기상 단기예보 · 전북특별자치도 완주군 이서면',
  page_start: 0,
  page_end: 0,
  label: '기상 단기예보 · 전북특별자치도 완주군 이서면',
  kind: 'data',
  url: '/weather',
}

test('realtime data source labels as 실시간 조회, not 문헌', () => {
  const label = getSourceActionLabel(dataSource)
  assert.ok(label.includes('실시간 조회'))
  assert.ok(!label.includes('문헌'))
})

test('realtime data source does not send the reader to another screen', () => {
  assert.equal(getSourceUrl(dataSource), '')
})

test('pdf source keeps 문헌 원문 label', () => {
  const label = getSourceActionLabel({
    index: 2, filename: 'manual.pdf', page_start: 3, page_end: 3, label: 'manual.pdf, p.3', kind: 'pdf',
  })
  assert.ok(label.includes('문헌 원문'))
})

test('file-like document titles read as names, page stays in its own badge', () => {
  const pdf = (label: string): SourceItem => ({ index: 4, filename: 'x.pdf', page_start: 40, page_end: 42, label, kind: 'pdf' })
  assert.equal(getSourceDisplayTitle(pdf('(2013 유기농) 고추 병해충 방제 매뉴얼.PDF, p.40-42')), '(2013 유기농) 고추 병해충 방제 매뉴얼')
  assert.equal(getSourceDisplayTitle(pdf('(고추)유기재배 매뉴얼_2009.PDF, p.8')), '(고추)유기재배 매뉴얼 2009')
  assert.equal(getSourceActionLabel(pdf('(고추)유기재배 매뉴얼_2009.PDF, p.8')), '(고추)유기재배 매뉴얼 2009 40-42쪽 문헌 원문 열기')
  // 웹 자료·실시간 조회 이름은 손대지 않는다
  assert.equal(getSourceDisplayTitle({ index: 1, label: 'NPIC_fact.pdf', kind: 'web' } as SourceItem), 'NPIC_fact.pdf')
  assert.equal(getSourceDisplayTitle(dataSource), dataSource.label || dataSource.filename)
})

test('snippets drop PDF private-use glyphs that render as boxes', () => {
  assert.equal(cleanSourceSnippet('\uE28C고추 탄저병의 발병 시기'), '고추 탄저병의 발병 시기')
})
