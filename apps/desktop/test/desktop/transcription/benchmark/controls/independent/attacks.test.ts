import { expect, it } from 'vitest'
import { contrast } from './attacks'
import type { Note } from '../../alignment'
const ref: Note[] = [
  [0, 200, 60],
  [200, 400, 60],
  [400, 600, 64],
  [670, 800, 64],
]
it('仅用完整可判的两侧短窗对照同键重起、异键和持续音，排除真实停顿', () => {
  const x = new Float64Array(80 * 3)
  x[22 * 3] = 1
  x[39 * 3 + 2] = 1
  const a = contrast(
    x,
    ref,
    [
      { start: 0, end: 400 },
      { start: 400, end: 800 },
    ],
    ref,
  )
  expect(a.controls).toBe(4)
  expect(a.repeat).toEqual({ events: 1, comparisons: 4, wins: { shape: 4, level: 2, flux: 2 } })
  expect(a.change).toEqual({ events: 1, comparisons: 4, wins: { shape: 2, level: 2, flux: 4 } })
  expect(a.failed[0]).toBeNull()
  expect(a.failed[1]).toEqual(a.repeat)
  expect(a.failed[2]).toEqual(a.change)
})
it('不从争议区或相邻音符借用中点，零对照保留零分母', () => {
  const x = new Float64Array(80 * 3).fill(1)
  const ranges = [{ start: 110, end: 490, ignore: [[350, 380] as const] }]
  const b = contrast(x, ref, ranges, ref)
  expect(b.controls).toBe(1)
  expect(b.change.events).toBe(0)
  expect(b.failed[2]).toBeNull()
  const c = contrast(x, ref, [{ start: 140, end: 260 }], ref)
  expect(c.controls).toBe(0)
  expect(c.repeat.comparisons).toBe(0)
  expect(c.repeat.events).toBe(1)
})

it('延音内另有更大波动时，中点优势不能冒充最强波动对照', () => {
  const x = new Float64Array(80 * 3)
  x[20 * 3] = 1
  x[6 * 3] = 2
  const a = contrast(x, ref, [{ start: 0, end: 600 }], ref)
  expect(a.repeat.wins.shape).toBe(3)
  expect(a.strongest.repeat.wins.shape).toBe(2)
  expect(a.strongest.failed[1]).toEqual(a.strongest.repeat)
})
