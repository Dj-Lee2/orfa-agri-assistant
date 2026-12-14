import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const boundary = readFileSync(new URL('../src/components/AppErrorBoundary.tsx', import.meta.url), 'utf8')

test('App routes are wrapped with the ORFA error boundary', () => {
  assert.match(app, /<AppErrorBoundary>[\s\S]*<BrowserRouter>[\s\S]*<Routes>/)
})

test('Error boundary provides Korean fallback and retry control', () => {
  assert.match(boundary, /componentDidCatch/)
  assert.match(boundary, /화면을 불러오지 못했습니다/)
  assert.match(boundary, /다시 시도/)
  assert.match(boundary, /window\.location\.reload/)
})
