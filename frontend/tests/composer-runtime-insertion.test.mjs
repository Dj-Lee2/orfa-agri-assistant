import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const thread = readFileSync(new URL('../src/components/thread.tsx', import.meta.url), 'utf8')

test('composer text insertion uses assistant-ui runtimes instead of DOM query hacks', () => {
  assert.match(thread, /useComposerRuntime\(\{ optional: true \}\)/)
  assert.match(thread, /composerRuntime\.setText\(currentValue \? `\$\{currentValue\}\\n\$\{text\}` : text\)/)
  assert.doesNotMatch(thread, /document\.querySelector/)
  assert.doesNotMatch(thread, /Object\.getOwnPropertyDescriptor\(HTMLTextAreaElement\.prototype, "value"\)/)
  assert.doesNotMatch(thread, /dispatchEvent\(new InputEvent/)
})
