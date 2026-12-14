import { useMeasuredWidth } from '@/lib/use-measured-width'
import { eitherItems, permittedItems, type ControlData, type ControlMeasure } from '../../../lib/pest-control'

// 작물 → 병해충 → 방제 수단 → 허용물질 항목을 잇는 그림. 글자는 화면 글자 크기 그대로 두고 상자 폭을 잰 폭에 맞춘다.
// 허용물질 항목 단은 항목이 붙은 수단이 있을 때만 그리고, 그때 폭이 모자라면(720 미만) 작물 상자를 뺀다(작물은 제목에 있다).
// 폭이 좁으면(창·휴대폰) 그리지 않는다 — 아래 수단 목록이 같은 내용을 글로 보여 준다.

const MIN_WIDTH = 440
const FULL_FROM = 720
const MAX_ROWS = 8
const ROW = 44
const BOX = 34
const PAD_X = 24 // 상자 안 좌우 여백 합
const MEASURE_MAX = 340

// 글자 폭 어림(label 단계 15px) — 한글·한자는 한 자 폭, 그 밖(숫자·영문·기호·공백)은 반 자쯤
function charWidth(char: string) {
  return /[\u1100-\u11ff\u3130-\u318f\uac00-\ud7a3\u4e00-\u9fff]/.test(char) ? 14.6 : char === ' ' ? 4.2 : 8.4
}

function textWidth(text: string) {
  let width = 0
  for (const char of text) width += charWidth(char)
  return width
}

function clip(text: string, room: number) {
  if (textWidth(text) <= room) return text
  let used = charWidth('…')
  let out = ''
  for (const char of text) {
    used += charWidth(char)
    if (used > room) break
    out += char
  }
  return `${out.trimEnd()}…`
}

function itemText(measure: ControlMeasure, permitted: ControlData['permitted']) {
  const items = permittedItems(measure, permitted)
  const either = eitherItems(measure, permitted)
  if (either.length) return either.map((item) => `${item.no}번`).join(' 또는 ')
  if (items.length === 0) return ''
  return items.length === 1 ? `${items[0].no}번 ${items[0].name}` : items.map((item) => `${item.no}번`).join(' · ')
}

export function ControlDiagram({ crop, pest, measures, permitted }: {
  crop: string
  pest: string
  measures: ControlMeasure[]
  permitted: ControlData['permitted']
}) {
  const [ref, width] = useMeasuredWidth<HTMLDivElement>(0)
  const rows = measures.slice(0, MAX_ROWS)
  const items = rows.map((measure) => itemText(measure, permitted))
  const hasItems = items.some(Boolean)
  const drawable = width >= MIN_WIDTH && rows.length > 0
  const full = width >= FULL_FROM
  const showCrop = full || !hasItems
  const roomy = width >= 620
  const pad = roomy ? 20 : 14
  const gap = full ? 40 : roomy && !hasItems ? 44 : 26
  const cropW = showCrop ? Math.min(roomy ? 124 : 92, Math.max(60, textWidth(crop) + PAD_X + 6)) : 0
  const pestW = Math.min(roomy ? 196 : 132, Math.max(76, textWidth(pest) + PAD_X + 6))
  const rest = width - pad * 2 - cropW - pestW - gap * ((showCrop ? 2 : 1) + (hasItems ? 1 : 0))
  const measureW = hasItems ? Math.floor(rest * 0.5) : Math.min(MEASURE_MAX, rest)
  const itemW = hasItems ? rest - measureW : 0
  // 수단 칸이 상한에 걸려 남는 폭은 양옆에 나눈다
  const used = cropW + pestW + measureW + itemW + gap * ((showCrop ? 2 : 1) + (hasItems ? 1 : 0))
  const x1 = Math.max(pad, (width - used) / 2)
  const x2 = showCrop ? x1 + cropW + gap : x1
  const x3 = x2 + pestW + gap
  const x4 = x3 + measureW + gap
  const height = Math.max(rows.length * ROW, ROW * 2) + pad * 2
  const mid = height / 2
  const top = (height - rows.length * ROW) / 2 + ROW / 2
  const curve = (ax: number, ay: number, bx: number, by: number) => `M${ax} ${ay} C${(ax + bx) / 2} ${ay},${(ax + bx) / 2} ${by},${bx} ${by}`
  const showCount = measureW >= 210

  return (
    <div ref={ref} className="[contain:inline-size]">
      {drawable ? (
        <svg
          className="orfa-kg-diagram"
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${crop} ${pest}와 방제 수단 ${rows.length}개${hasItems ? ', 허용물질 항목' : ''}을 이은 그림`}
        >
          {showCrop ? <path className="orfa-kg-edge" d={curve(x1 + cropW, mid, x2, mid)} /> : null}
          {rows.map((measure, index) => {
            const y = top + index * ROW
            return (
              <g key={measure.m}>
                <path className="orfa-kg-edge" d={curve(x2 + pestW, mid, x3, y)} />
                {items[index] ? <path className="orfa-kg-edge" d={curve(x3 + measureW, y, x4, y)} /> : null}
              </g>
            )
          })}
          {showCrop ? (
            <g data-tone="crop">
              <rect x={x1} y={mid - BOX / 2} width={cropW} height={BOX} rx={8} />
              <text x={x1 + cropW / 2} y={mid} textAnchor="middle" dominantBaseline="central">{clip(crop, cropW - PAD_X)}</text>
            </g>
          ) : null}
          <g data-tone="pest">
            <rect x={x2} y={mid - BOX / 2} width={pestW} height={BOX} rx={8} />
            <text x={x2 + pestW / 2} y={mid} textAnchor="middle" dominantBaseline="central">{clip(pest, pestW - PAD_X)}</text>
          </g>
          {rows.map((measure, index) => {
            const y = top + index * ROW
            const count = showCount && measure.b ? `${measure.b}권` : ''
            const countW = count ? textWidth(count) + 10 : 0
            return (
              <g key={measure.m}>
                <g data-tone="measure">
                  <rect x={x3} y={y - BOX / 2} width={measureW} height={BOX} rx={8} />
                  <text x={x3 + PAD_X / 2} y={y} dominantBaseline="central">{clip(measure.m, measureW - PAD_X - countW)}</text>
                  {count ? <text data-part="count" x={x3 + measureW - PAD_X / 2} y={y} textAnchor="end" dominantBaseline="central">{count}</text> : null}
                </g>
                {items[index] ? (
                  <g data-tone="item">
                    <rect x={x4} y={y - BOX / 2} width={itemW} height={BOX} rx={8} />
                    <text x={x4 + PAD_X / 2} y={y} dominantBaseline="central">{clip(items[index], itemW - PAD_X)}</text>
                  </g>
                ) : null}
              </g>
            )
          })}
        </svg>
      ) : null}
    </div>
  )
}
