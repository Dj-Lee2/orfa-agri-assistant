import { test } from 'vitest'
import assert from 'node:assert/strict'

import { normalizeSources } from '../src/lib/chat-sources.ts'

test('normalizeSources keeps source arrays independent per assistant answer', () => {
  const firstAnswerSources = normalizeSources([
    { index: 1, filename: 'lettuce.pdf', page_start: 12, page_end: 13, kind: 'pdf' },
  ])
  const secondAnswerSources = normalizeSources([
    { index: 1, filename: 'cabbage.pdf', page_start: 22, page_end: 22, kind: 'pdf' },
  ])

  assert.equal(firstAnswerSources[0].filename, 'lettuce.pdf')
  assert.equal(firstAnswerSources[0].label, 'lettuce.pdf, p.12-13')
  assert.equal(secondAnswerSources[0].filename, 'cabbage.pdf')
  assert.equal(secondAnswerSources[0].label, 'cabbage.pdf, p.22')
  assert.notDeepEqual(firstAnswerSources, secondAnswerSources)
})

test('normalizeSources keeps realtime data kind from chat function calling', () => {
  const sources = normalizeSources([
    {
      index: 2,
      filename: '기상 단기예보 · 전남 나주시 남평읍',
      kind: 'data',
      url: '/weather',
      publisher: 'ORFA 실시간 조회',
      checked_at: '2026-08-12 12:00 KST',
      snippet: '기온 27.3℃ · 습도 78%',
    },
    { index: 3, filename: 'x', kind: 'benefit' },
  ])

  assert.equal(sources[0].kind, 'data')
  assert.equal(sources[0].publisher, 'ORFA 실시간 조회')
  // 미지 kind는 계속 undefined로 지운다 (렌더 폴백 'pdf').
  assert.equal(sources[1].kind, undefined)
})

test('normalizeSources fills stable labels and preserves web/note source fields', () => {
  const sources = normalizeSources([
    { index: '2', title: '농업기술포털 자료', kind: 'web', url: 'https://example.org/a', publisher: 'RDA' },
    { filename: 'field-note.md', label: '현장 노트', kind: 'note', checked_at: '2026-07-03T00:00:00Z' },
  ])

  assert.equal(sources[0].index, 2)
  assert.equal(sources[0].label, '농업기술포털 자료')
  assert.equal(sources[0].kind, 'web')
  assert.equal(sources[0].publisher, 'RDA')
  assert.equal(sources[1].index, 2)
  assert.equal(sources[1].label, '현장 노트')
  assert.equal(sources[1].kind, 'note')
  assert.equal(sources[1].checked_at, '2026-07-03T00:00:00Z')
})
