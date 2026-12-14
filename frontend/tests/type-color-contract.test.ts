import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'
import { cn } from '../src/lib/utils'

// 2026-10-03 글자 크기·색 개편(남색·겨자) 계약 — docs/DESIGN.md §3·§4
const srcDir = new URL('../src/', import.meta.url).pathname
const styles = readFileSync(join(srcDir, 'index.css'), 'utf8')

function walk(dir: string, out: string[] = []) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (/\.(tsx|ts)$/.test(name)) out.push(path)
  }
  return out
}

function hex(name: string, block = styles) {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9a-f]{6})`, 'i'))
  assert.ok(match, `${name} 없음`)
  return match[1]
}

function contrast(a: string, b: string) {
  const lum = (h: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m)
  return (x + 0.05) / (y + 0.05)
}

test('type scale: body 17px, smallest step 15px (rem — 기본 16px 기준)', () => {
  assert.match(styles, /--text-body: 1\.0625rem;/)
  assert.match(styles, /--text-label: 0\.9375rem;/)
  assert.match(styles, /--orfa-base-font-size: 1\.0625rem;/)
})

test('no hand-written text size below 15px outside map overlays', () => {
  const allowed = new Set(['components/dashboard/env-map/MapLegend.tsx', 'components/dashboard/env-map/RegionPanel.tsx'])
  const offenders: string[] = []
  for (const file of walk(srcDir)) {
    const rel = file.slice(srcDir.length)
    if (rel.startsWith('components/ui/') || allowed.has(rel)) continue
    const source = readFileSync(file, 'utf8')
    for (const m of source.matchAll(/text-\[(\d+)px\]/g)) if (Number(m[1]) < 15) offenders.push(`${rel} ${m[0]}`)
    for (const m of source.matchAll(/text-\[(\d*\.?\d+)rem\]/g)) if (Number(m[1]) < 0.9375) offenders.push(`${rel} ${m[0]}`)
  }
  assert.deepEqual(offenders, [])
})

test('every text colour step reads at 4.5:1 on the canvas and on cards', () => {
  for (const step of ['--orfa-ink', '--orfa-text', '--orfa-text-soft', '--orfa-muted', '--orfa-faint']) {
    assert.ok(contrast(hex(step), hex('--orfa-canvas')) >= 4.5, `${step} on canvas`)
    assert.ok(contrast(hex(step), hex('--orfa-surface')) >= 4.5, `${step} on card`)
    assert.ok(contrast(hex(step), hex('--orfa-tint')) >= 4.5, `${step} on selected row`)
  }
  assert.ok(contrast('#ffffff', hex('--orfa-brand')) >= 4.5, 'white on navy button')
})

test('navy sidebar with mustard marker, readable menu text', () => {
  assert.match(styles, /--sidebar: var\(--orfa-nav\);/)
  assert.match(styles, /--sidebar-primary: var\(--orfa-mustard\);/)
  assert.ok(contrast(hex('--orfa-nav-text'), hex('--orfa-nav')) >= 7)
  assert.ok(contrast(hex('--orfa-nav-muted'), hex('--orfa-nav')) >= 4.5)
  assert.ok(contrast(hex('--orfa-mustard'), hex('--orfa-nav')) >= 4.5)
  assert.ok(contrast('#ffffff', hex('--orfa-nav-active')) >= 4.5)
  // 사이드바 안에서는 글자·선 토큰을 어두운 바탕용으로 다시 맞춘다
  assert.match(styles, /\[data-sidebar="sidebar"\] \{[\s\S]*?--orfa-muted: var\(--orfa-nav-muted\);/)
})

test('cn keeps a type step when a text colour is merged in', () => {
  assert.equal(cn('text-title', 'text-danger'), 'text-title text-danger')
  assert.equal(cn('text-label', 'text-body'), 'text-body')
  assert.equal(cn('text-danger', 'text-foreground'), 'text-foreground')
})
