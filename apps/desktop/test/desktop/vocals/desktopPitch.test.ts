import { expect, it } from 'vitest'
import {
  applyEdits,
  changeable,
  revisedScore,
  type Score,
} from '../../../electron/renderer/vocals/analysis/changes'
import { pitches, pendingPitch, pitchGrid } from '../../../electron/renderer/vocals/analysis/pitch'
import type { Phrasing } from '../../../src/library/score/phrasing'
import { readExpression } from '../../../src/library/score/expression'

const notes: Phrasing = [
  [0, 500, 68, 65],
  [500, 1000, 57, 77],
  [1000, 1250, 62, 76],
  [1250, 1500, 70, 65],
]
const result = new Int32Array([
  68, 69, 6898, 980, 57, 69, 6900, 990, 62, 62, 6781, 701, 70, 70, 0, 0,
])
const items = pitches(notes, result)
const edits = items.filter(changeable)
const sections = [
  {
    name: '一',
    bars: [
      {
        symbol: 'C',
        pitches: [68, null, 56, null, 62, 70, 0, null],
        strengths: [73, 58, 76, 65, 1],
      },
      'C 1-------',
    ],
  },
]
const data: Score = {
  format: 'JSON',
  title: '原谱',
  author: '音芽',
  sheet: {
    bpm: 120,
    sections,
    phrasing: notes,
    expression: notes.map(([start, end]) => ({
      step: 0.01,
      cents: Array((end - start) / 10).fill(95),
      levels: Array((end - start) / 10).fill(0.85),
    })),
  },
}
it('独立识别小音程和八度候选，未测到和有偏移但证据不足分开处理', () => {
  expect(edits.map((n) => n.index)).toEqual([0, 1])
  expect(items.map(pendingPitch)).toEqual([false, false, true, false])
  expect(() => applyEdits(notes, [items[2]!])).toThrow()
  expect(applyEdits(notes, edits)).toEqual([
    [0, 500, 69, 65],
    [500, 1000, 69, 77],
    ...notes.slice(2),
  ])
})
it('拒绝替换原键、错误音程、证据不符、越界与缺列', () => {
  for (const [i, n] of [
    [0, 60],
    [1, 72],
    [1, 20],
    [2, 6799],
    [3, 1001],
    [3, 30],
    [15, 1],
  ] as const) {
    const wrong = result.slice()
    wrong[i] = n
    expect(() => pitches(notes, wrong)).toThrow()
  }
  expect(() => pitches(notes, result.subarray(4))).toThrow()
})
it('只同步练习谱未改过的对应键，手工修订与简谱行原样保留', () => {
  const before = structuredClone(data)
  const projected = pitchGrid(data.sheet, notes, applyEdits(notes, edits))
  expect(projected.count).toBe(1)
  const original = revisedScore(data, notes, edits, '副本', false)
  const copy = revisedScore(data, notes, edits, '副本', false, true)
  expect(original.sheet.sections).toEqual(sections)
  expect(copy.sheet.sections).toEqual([
    {
      name: '一',
      bars: [
        {
          symbol: 'C',
          pitches: [69, null, 56, null, 62, 70, 0, null],
          strengths: [73, 58, 76, 65, 1],
        },
        'C 1-------',
      ],
    },
  ])
  expect(data).toEqual(before)
})
it('音高变化只移除朝目标键偏移的部分，八度与原曲线相对位置相同', () => {
  const copy = revisedScore(data, notes, edits, '副本', false)
  const curves = copy.sheet.expression as unknown[]
  expect(readExpression(curves[0], 500)?.cents[0]).toBe(0)
  expect(readExpression(curves[1], 500)?.cents[0]).toBe(95)
  expect(readExpression(curves[0], 500)?.levels[0]).toBe(0.85)
  expect(curves.slice(2)).toEqual((data.sheet.expression as unknown[]).slice(2))
})
