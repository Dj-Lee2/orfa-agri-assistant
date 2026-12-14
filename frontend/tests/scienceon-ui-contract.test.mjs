import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'vitest'

const app = readFileSync(new URL('../src/App.tsx', import.meta.url), 'utf8')
const sidebar = readFileSync(new URL('../src/components/layout/Sidebar.tsx', import.meta.url), 'utf8')
const navItems = readFileSync(new URL('../src/components/layout/nav-items.ts', import.meta.url), 'utf8')
const layout = readFileSync(new URL('../src/components/layout/Layout.tsx', import.meta.url), 'utf8')
const info = readFileSync(new URL('../src/components/layout/InfoDialog.tsx', import.meta.url), 'utf8')
const thread = readFileSync(new URL('../src/components/thread.tsx', import.meta.url), 'utf8')
const mobileComposerOptions = readFileSync(new URL('../src/components/chat-thread/mobile-composer-options.tsx', import.meta.url), 'utf8')
const markdownText = readFileSync(new URL('../src/components/markdown-text.tsx', import.meta.url), 'utf8')
const research = readFileSync(new URL('../src/components/dashboard/ResearchPage.tsx', import.meta.url), 'utf8')
const api = readFileSync(new URL('../src/api/scienceon.ts', import.meta.url), 'utf8')
const styles = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')

test('research route, page copy, and same-origin endpoint follow the shared contract', () => {
  const researchContractSource = `${research}\n${api}`
  assert.match(readFileSync(new URL('../src/app-pages.ts', import.meta.url), 'utf8'), /export const ResearchPage = lazyPage\(\(\) => import\('\.\/components\/dashboard\/ResearchPage'\)\)/)
  assert.match(app, /path="\/research"/)
  assert.match(research, /<PageFrame title="논문·연구자료"/)
  assert.match(research, /검색 결과가 없습니다\. 다른 검색어로 다시 찾아보세요\./)
  assert.match(researchContractSource, /연구자료를 불러오지 못했습니다\. 잠시 후 다시 시도해 주세요\./)
  assert.match(research, /상세 검색/)
  assert.match(research, />논문</)
  assert.match(research, />연구보고서</)
  assert.match(research, /maxLength=\{SCIENCEON_QUERY_MAX_LENGTH\}/)
  assert.match(research, /상세정보 보기/)
  assert.match(research, /초록·키워드 보기/)
  assert.match(research, /원문 확인/)
  assert.match(research, /ScienceON 상세/)
  assert.match(research, /Math\.min\(SCIENCEON_MAX_PAGE/)
  assert.match(research, /aria-disabled=\{loading \|\| nextDisabled\}/)
  assert.doesNotMatch(research, /disabled=\{nextDisabled\}/)
  assert.match(research, /error\.status !== 404/)
  assert.match(research, /detailHeadingRef\.current\?\.focus/)
  assert.match(research, /loading && activeRequestMatchesDraft/)
  assert.match(research, /이 페이지의 자료를 표시하지 못했습니다/)
  assert.match(research, /scienceOnSearchPath/)
  assert.match(research, /useNavigate\(\)/)
  assert.doesNotMatch(research, /window\.history\.pushState/)
  assert.match(styles, /@media \(min-width: 640px\)[\s\S]*repeat\(2, minmax\(0, 1fr\)\)/)
  assert.match(styles, /@media \(min-width: 1024px\)[\s\S]*orfa-research-filters/)
  assert.doesNotMatch(research, /<main className="orfa-page-body">/)
  assert.match(api, /const SEARCH_ENDPOINT = '\/api\/scienceon\/search'/)
  assert.match(api, /const DETAIL_ENDPOINT_PATTERN = \/\^/)
  assert.match(api, /credentials: 'same-origin'/)
  assert.doesNotMatch(api, /console\.(log|warn|error)/)
})

test('sidebar exposes 논문·연구자료 in the 찾아보기 section', () => {
  const library = navItems.indexOf("label: '찾아보기'")
  const research = navItems.indexOf("label: '논문·연구자료'")
  const next = navItems.indexOf("label: '다른 사이트'")
  assert.ok(library >= 0 && research > library && research < next, 'research item should sit under 찾아보기')
  assert.match(navItems, /BookOpenText/)
  assert.match(navItems, /activePaths: \['\/research'\]/)
})

test('site info feature list follows the sidebar menu itself', () => {
  assert.match(info, /NAV_ITEMS\.map/)
  assert.match(info, /ScienceON \(KISTI\) 논문·연구보고서 검색과 상세 서지정보/)
})

test('public copy avoids implementation-only labels and decorative helper noise', () => {
  // 음성 입력 개인정보 한 줄(merged #17)만 외부 처리자 이름을 밝힌다 — 그 문장을 뺀 나머지에 모델·업체 이름이 없어야 한다
  const voicePrivacyLine = '음성 입력은 글자로 바꾸기 위해 외부 AI(OpenAI)로 보내며, ORFA는 녹음을 저장하지 않습니다.'
  assert.equal(info.split(voicePrivacyLine).length, 2)
  const visibleCopySources = [info.replace(voicePrivacyLine, ''), thread, mobileComposerOptions, markdownText, styles].join('\n')
  assert.match(info, /답변 방식/)
  assert.doesNotMatch(visibleCopySources, /GPT-5|OpenAI|ADVANCED_MODEL_LABEL|STANDARD_MODEL_LABEL/)
  assert.doesNotMatch(visibleCopySources, /Publish URL|옵시디언 Publish/)
  assert.doesNotMatch([info, app, sidebar, layout].join('\n'), /AI 상담|기존 상담 홈|지식 그래프|공개 링크 없음|공개 노트|495개/)
  assert.doesNotMatch(visibleCopySources, /✨|🎤|☔|🌱/)
  assert.doesNotMatch(styles, /letter-spacing:\s*-0\.[0-9]+em/)
  assert.doesNotMatch(markdownText, /border-l-4/)
})

test('frontend production files do not expose provider internals', () => {
  const productionSource = [app, sidebar, layout, info, research, api].join('\n')
  assert.doesNotMatch(productionSource, /openapicall\.do/)
  assert.doesNotMatch(productionSource, /apigateway\.kisti\.re\.kr/)
  assert.doesNotMatch(productionSource, /parameterData/)
  assert.doesNotMatch(productionSource, /JAKO|JAFO|TRKO|KOSEN|NPAP|DIKO/)
  assert.doesNotMatch(productionSource, /Client ID/)
  assert.doesNotMatch(productionSource, /session_id/)
  assert.doesNotMatch(productionSource, /원본 XML/)
})
