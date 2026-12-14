// 차트 말풍선 위치 — 직접 그린 SVG 차트(영농 일지 기록 달력 등)가 함께 쓴다.

/**
 * 차트 말풍선 위치(px, 차트 상자 기준). 말풍선은 가장자리에서 edge만큼 안쪽으로 당기고,
 * 꼬리는 가리킨 점을 향하도록 그 차이(caretDx)를 따로 돌려준다.
 */
export function chartTipPlacement(anchorX: number, boxWidth: number, edge: number): { left: number; caretDx: number } {
  const left = Math.min(Math.max(anchorX, edge), Math.max(edge, boxWidth - edge))
  return { left, caretDx: anchorX - left }
}
