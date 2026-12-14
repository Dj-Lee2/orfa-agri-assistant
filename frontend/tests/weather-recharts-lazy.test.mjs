import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'vitest'

// 기상 화면은 차트 라이브러리 없이 막대·숫자로 그린다(2026-10 '내 농장' 개편) — 첫 화면 묶음이 커지지 않게.
const dir = new URL('../src/components/dashboard/weather/', import.meta.url)
const files = readdirSync(dir).filter((name) => /\.tsx?$/.test(name)).map((name) => readFileSync(new URL(name, dir), 'utf8'))
const panel = readFileSync(new URL('../src/components/dashboard/WeatherPanel.tsx', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')

test('weather screen does not import recharts and stays lazy-loaded', () => {
  for (const src of [panel, ...files]) assert.doesNotMatch(src, /from 'recharts'/)
  assert.match(readFileSync(new URL('../src/app-pages.ts', import.meta.url), 'utf8'), /export const WeatherPage = lazyPage\(\(\) => import\('\.\/components\/dashboard\/WeatherPage'\)\)/)
})
