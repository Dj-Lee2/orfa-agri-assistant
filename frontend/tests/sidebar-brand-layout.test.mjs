import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const sidebar = readFileSync(new URL('../src/components/layout/Sidebar.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')

test('sidebar brand keeps its sub-wordmark on one line', () => {
  assert.match(sidebar, /orfa-sidebar-wordmark-sub[^>]*>유기농업 AI 어시스턴트</)

  const start = styles.indexOf('.orfa-sidebar-wordmark-sub')
  const block = styles.slice(start, styles.indexOf('}', start) + 1)
  assert.ok(start >= 0, 'sub-wordmark CSS block is missing')
  assert.match(block, /white-space:\s*nowrap/)
})
