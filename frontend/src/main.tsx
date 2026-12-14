import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { preloadRoutePage } from './app-pages'

// 지금 주소의 화면 조각을 받은 뒤 그리기 시작한다 — 사이드바·머리만 있고 본문이 빈 중간 화면을 없앤다.
// 그동안은 index.html의 사이드바 자리표시가 보인다. 느린 망에서 너무 오래 기다리지 않게 1.2초가 넘으면 그냥 그린다.
const FIRST_PAGE_WAIT_MS = 1200

function render() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
}

void Promise.race([
  preloadRoutePage(window.location.pathname),
  new Promise<void>((resolve) => window.setTimeout(resolve, FIRST_PAGE_WAIT_MS)),
]).then(render)
