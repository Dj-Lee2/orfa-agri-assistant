// ORFA 브랜드 마크(2026-10-05 확정 15번 '네 칸 글자 블록'): 남색 둥근 바탕에 O·R·F·A 타일 넷, A 만 겨자.
// 글자는 글꼴에 안 기대고 직접 그린 path 라 어디서나 같게 보인다. 원본·파비콘은 public/brand/, public/favicon*.
// 사이드바·안내 창 등 화면 안에서는 이 컴포넌트를 쓴다(이미지 요청 없이 또렷하게 확대·축소).
// 색은 로고 전용 토큰(--orfa-logo-*, index.css :root)만 — 사이드바 다크 테마가 --orfa-ink 를 밝은 색으로
// 덮어써도 로고 색은 그대로여야 하기 때문(A 타일 글자가 흰색이 되면 안 된다).

const NAVY = 'var(--orfa-logo-navy)'
const INK = 'var(--orfa-logo-ink)'
const MUSTARD = 'var(--orfa-logo-mustard)'
const WHITE = 'var(--orfa-logo-white)'
const S = 18 // 획 굵기(글자 100 기준)

const GLYPH: Record<'O' | 'R' | 'F' | 'A', string> = {
  O: `M50 14 C29 14 17 29 17 50 C17 71 29 86 50 86 C71 86 83 71 83 50 C83 29 71 14 50 14 Z M50 ${14 + S} C62.5 ${14 + S} ${83 - S} 36 ${83 - S} 50 C${83 - S} 64 62.5 ${86 - S} 50 ${86 - S} C37.5 ${86 - S} ${17 + S} 64 ${17 + S} 50 C${17 + S} 36 37.5 ${14 + S} 50 ${14 + S} Z`,
  R: `M22 14 H56 C70 14 79 23 79 36 C79 46 73 53 65 56 L80 86 H60 L47 59 H40 V86 H22 Z M40 ${14 + S - 2} V${59 - 16} H55 C60 ${59 - 16} 62 ${59 - 19} 62 36 C62 32 60 ${14 + S - 2} 55 ${14 + S - 2} Z`,
  F: `M24 14 H78 V${14 + S} H${24 + S} V43 H72 V${43 + S} H${24 + S} V86 H24 Z`,
  A: `M41 14 H59 L82 86 H63 L58.5 71 H41.5 L37 86 H18 Z M45.5 57 H54.5 L50 41 Z`,
}

const TILE = 21.5
const GAP = 3
const PAD = (64 - (TILE * 2 + GAP)) / 2
const CELLS: Array<{ ch: keyof typeof GLYPH; x: number; y: number; accent: boolean }> = [
  { ch: 'O', x: PAD, y: PAD, accent: false },
  { ch: 'R', x: PAD + TILE + GAP, y: PAD, accent: false },
  { ch: 'F', x: PAD, y: PAD + TILE + GAP, accent: false },
  { ch: 'A', x: PAD + TILE + GAP, y: PAD + TILE + GAP, accent: true },
]

type Props = {
  /** 한 변 px (기본 32) */
  size?: number
  /**
   * 바탕: 'navy'(기본) 남색 둥근 바탕에 흰 타일 — 밝은 화면·파비콘용.
   * 'white' 흰 둥근 바탕에 남색 타일 — 남색 사이드바처럼 어두운 바탕 위에서 마크 윤곽이 살게.
   * 'none' 바탕 없이 남색 타일만 — 밝은 바탕 위 독립 표기.
   */
  background?: 'navy' | 'white' | 'none'
  className?: string
  title?: string
}

export default function BrandMark({ size = 32, background = 'navy', className, title }: Props) {
  const onNavy = background === 'navy'
  const tileFill = onNavy ? WHITE : NAVY
  const tileInk = onNavy ? NAVY : WHITE
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      focusable="false"
    >
      {background === 'navy' ? <rect width="64" height="64" rx="14" fill={NAVY} /> : null}
      {background === 'white' ? <rect width="64" height="64" rx="14" fill={WHITE} /> : null}
      {CELLS.map((c) => (
        <g key={c.ch}>
          <rect x={c.x} y={c.y} width={TILE} height={TILE} rx="4.6" fill={c.accent ? MUSTARD : tileFill} />
          <g transform={`translate(${c.x} ${c.y}) scale(${TILE / 100})`} fill={c.accent ? INK : tileInk}>
            <path d={GLYPH[c.ch]} fillRule="evenodd" />
          </g>
        </g>
      ))}
    </svg>
  )
}
