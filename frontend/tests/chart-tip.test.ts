import { describe, expect, test } from 'vitest'

import { chartTipPlacement } from '../src/lib/chart-tip.ts'

describe('차트 말풍선', () => {
  test('가장자리에서는 말풍선만 안쪽으로 들어오고 꼬리는 가리킨 점을 향한다', () => {
    expect(chartTipPlacement(200, 400, 64)).toEqual({ left: 200, caretDx: 0 })
    const left = chartTipPlacement(12, 400, 64)
    expect(left.left).toBe(64)
    expect(left.left + left.caretDx).toBe(12)
    const right = chartTipPlacement(395, 400, 64)
    expect(right.left).toBe(336)
    expect(right.left + right.caretDx).toBe(395)
  })
})
