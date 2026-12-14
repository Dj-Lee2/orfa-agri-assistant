import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const thread = readFileSync(new URL('../src/components/thread.tsx', import.meta.url), 'utf8')
const mobileOptions = readFileSync(new URL('../src/components/chat-thread/mobile-composer-options.tsx', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')

test('mobile composer moves secondary modes into one accessible settings control', () => {
  assert.match(thread, /useIsMobile\(\)/)
  assert.match(thread, /<MobileComposerOptions \/>/)
  assert.match(mobileOptions, /aria-label="답변 설정"/)
  assert.equal((mobileOptions.match(/role="switch"/g) || []).length, 2)
  assert.match(mobileOptions, /aria-checked=\{advanced\}/)
  assert.match(mobileOptions, /aria-checked=\{voiceEnabled\}/)
  assert.equal((mobileOptions.match(/orfa-composer-option-switch/g) || []).length, 4)
  assert.doesNotMatch(mobileOptions, /\{advanced \? "켜짐" : "꺼짐"\}/)
  assert.doesNotMatch(mobileOptions, /\{voiceEnabled \? "켜짐" : "꺼짐"\}/)
})

test('mobile composer keeps a short placeholder and 44px primary touch targets', () => {
  assert.match(thread, /COMPOSER_MOBILE_PLACEHOLDER = "ORFA한테 물어보세요"/)
  // 자리표시 글자가 입력창 세로 가운데 — 위아래 안쪽 여백 11px + 줄 22px = 44px
  assert.match(styles, /\.orfa-composer-main-row \.aui-composer-input \{[^}]*padding: 11px 8px;[^}]*line-height: 1\.375;/s)
  assert.match(thread, /placeholder=\{isMobile \? COMPOSER_MOBILE_PLACEHOLDER : COMPOSER_PLACEHOLDER\}/)

  const mobileComposerStyles = styles.slice(styles.indexOf('@media (max-width: 767px) {', styles.indexOf('.orfa-composer-footer')))
  assert.match(mobileComposerStyles, /\.orfa-composer-options-summary/)
  assert.match(mobileComposerStyles, /min-width:\s*44px/)
  assert.match(mobileComposerStyles, /min-height:\s*44px/)
  assert.match(mobileComposerStyles, /\.orfa-composer-actions\s*\{[^}]*gap:\s*0\.25rem/s)
})
