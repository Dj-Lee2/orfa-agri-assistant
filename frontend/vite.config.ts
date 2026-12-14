import path from "path"
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import type { Plugin } from 'vite'

// Pretendard 동적 부분집합 중 거의 모든 화면이 쓰는 묶음(사이드바·머리·숫자·자주 쓰는 한글)을 미리 받는다.
// 글꼴은 글자가 그려진 뒤에야 받기 시작해서, 강력 새로고침(캐시 무시)마다 사이드바·최근 대화 글자가
// 기본 글꼴로 먼저 보였다가 바뀌었다(2026-11 형님 지적). 목록 = 사이드바·머리 글자(늘 보이는 글)가 쓰는 번호(9개, 약 230KB) —
// 자주 쓰는 한글이 다 들어 있어 최근 대화 제목도 대부분 덮는다. 화면마다 다른 드문 글자는 미리 받지 않는다(16개 400KB는 느린 망 첫 그림이 2초 늦음).
// fetchpriority=low — 높은 우선순위로 받으면 느린 망에서 CSS·JS와 다퉈 첫 그림이 4초 넘게 늦어졌다(실측).
// PC(768px 이상)에서만 — 사이드바가 처음부터 보이는 곳. 휴대폰은 사이드바가 닫힌 서랍이고 망이 느릴 수 있어 받지 않는다.
// 대가: 빠른 망에서 첫 그림 약 0.05초, 1.6Mbps 느린 망에서 약 1초 늦어진다(대신 사이드바 글꼴이 바뀌는 깜빡임이 거의 없다).
const PRETENDARD_PRELOAD_SUBSETS = [81, 82, 85, 86, 87, 88, 89, 90, 91]

function preloadPretendard(): Plugin {
  return {
    name: 'orfa-preload-pretendard',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const files = Object.keys(ctx.bundle ?? {})
        const links = PRETENDARD_PRELOAD_SUBSETS.map((n) => files.find((f) => new RegExp(`PretendardVariable\\.subset\\.${n}-[^/]+\\.woff2$`).test(f)))
          .filter((f): f is string => Boolean(f))
          .map((f) => `<link rel="preload" href="/${f}" as="font" type="font/woff2" crossorigin fetchpriority="low" media="(min-width: 768px)">`)
        return html.replace('</title>', `</title>\n    ${links.join('\n    ')}`)
      },
    },
  }
}

// 지금 주소의 화면 조각(지연 로드 청크)을 HTML을 읽는 순간 받기 시작한다 — 예전엔 앱 스크립트가 돈 뒤에야 받기 시작해
// 새로고침마다 사이드바·머리만 있고 본문이 빈 화면이 0.3초쯤 보였다(2026-11 강력 새로고침 전수 조사).
// 주소 → 화면 파일 표는 App.tsx 라우트와 같게 둔다(빠져도 미리 받기만 안 할 뿐 동작은 그대로).
const ROUTE_PAGE_MODULES: Record<string, string> = {
  '/': 'src/components/chat/ChatPage.tsx',
  '/chat': 'src/components/chat/ChatPage.tsx',
  '/map': 'src/components/dashboard/EnvMapPage.tsx',
  '/weather': 'src/components/dashboard/WeatherPage.tsx',
  '/soil': 'src/components/dashboard/SoilPage.tsx',
  '/farm': 'src/components/parcels/ParcelListPage.tsx',
  '/farm/*': 'src/components/parcels/ParcelDashboardPage.tsx',
  '/fertilizer': 'src/components/dashboard/FertilizerPage.tsx',
  '/materials': 'src/components/dashboard/MaterialsPage.tsx',
  '/pest-control': 'src/components/dashboard/PestControlPage.tsx',
  '/diary': 'src/components/dashboard/FarmDiaryPage.tsx',
  '/crop': 'src/components/dashboard/CropPestPage.tsx',
  '/calendar': 'src/components/dashboard/calendar/CalendarPage.tsx',
  '/research': 'src/components/dashboard/ResearchPage.tsx',
}

function preloadRouteChunks(): Plugin {
  return {
    name: 'orfa-preload-route-chunks',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle ?? {}
        const chunks = Object.values(bundle).filter((item) => item.type === 'chunk')
        const map: Record<string, string[]> = {}
        for (const [route, modulePath] of Object.entries(ROUTE_PAGE_MODULES)) {
          const page = chunks.find((chunk) => chunk.facadeModuleId?.replace(/\\/g, '/').endsWith(`/${modulePath}`))
          if (!page) continue
          const files = new Set<string>()
          const visit = (fileName: string) => {
            if (files.has(fileName) || html.includes(`/${fileName}"`)) return
            files.add(fileName)
            const chunk = bundle[fileName]
            if (chunk && chunk.type === 'chunk') chunk.imports.forEach(visit)
          }
          visit(page.fileName)
          const css = [...files].flatMap((fileName) => {
            const chunk = bundle[fileName]
            return chunk && chunk.type === 'chunk' ? [...(chunk.viteMetadata?.importedCss ?? [])] : []
          })
          map[route] = [...files, ...css.filter((file) => !html.includes(`/${file}"`))].map((file) => `/${file}`)
        }
        const script = `<script>(function(){try{var m=${JSON.stringify(map)};var p=location.pathname.replace(/\\/+$/,'')||'/';var f=m[p]||(p.indexOf('/farm/')===0?m['/farm/*']:null);if(!f)return;for(var i=0;i<f.length;i++){var l=document.createElement('link');if(/\\.css$/.test(f[i])){l.rel='preload';l.as='style'}else{l.rel='modulepreload';l.crossOrigin=''}l.href=f[i];document.head.appendChild(l)}}catch(e){}})()</script>`
        return html.replace('</title>', `</title>\n    ${script}`)
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), tailwindcss(), preloadPretendard(), preloadRouteChunks()],
  resolve: {
    tsconfigPaths: true,
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rolldownOptions: {
      output: {
        // manualChunks(지원 종료 예정)는 고른 모듈의 의존성까지 같은 청크로 끌고 가서, recharts가 쓰는
        // clsx·use-sync-external-store가 orfa-charts에 들어가고 첫 화면이 차트 청크(gzip ~108KB)를 미리 받았다.
        // codeSplitting 그룹은 우선순위가 높은 그룹이 먼저 모듈을 가져가므로 공용 유틸을 먼저 묶는다.
        // zustand는 첫 화면(chatStore)이 쓰는데, 그룹은 잡은 모듈의 의존성까지 끌고 가서 assistant-ui 쪽 그룹에 들어가면
        // 모든 화면이 채팅 청크(gzip ~102KB)를 미리 받는다(2026-11 기술 점검) — 공용 UI 그룹이 먼저 가져간다.
        codeSplitting: {
          groups: [
            { name: 'orfa-react', test: /node_modules[\\/](react|react-dom|react-router-dom|scheduler)[\\/]/, priority: 60 },
            { name: 'orfa-ui', test: /node_modules[\\/](clsx|use-sync-external-store|@base-ui|radix-ui|lucide-react|class-variance-authority|tailwind-merge|zustand)[\\/]/, priority: 50 },
            { name: 'orfa-assistant', test: /node_modules[\\/]@assistant-ui[\\/]/, priority: 40 },
            { name: 'orfa-markdown', test: /node_modules[\\/](react-markdown|remark-gfm|unified|remark-[^\\/]+|rehype-[^\\/]+|micromark[^\\/]*|mdast-[^\\/]+|hast-[^\\/]+|unist-[^\\/]+)[\\/]/, priority: 30 },
            { name: 'orfa-map', test: /node_modules[\\/](maplibre-gl|@maplibre)[\\/]/, priority: 25 },
            { name: 'orfa-charts', test: /node_modules[\\/](recharts|d3-[^\\/]+|victory-vendor)[\\/]/, priority: 20 },
            { name: 'orfa-vendor', test: /node_modules[\\/]/, priority: 10 },
          ],
        },
      },
    },
  },
  // MapLibre 작업자(worker)를 ES 모듈로 묶는다(작업자가 공용 청크를 import).
  worker: { format: 'es' },
  server: {
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
})
