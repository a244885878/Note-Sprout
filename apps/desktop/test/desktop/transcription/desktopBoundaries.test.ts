import { expect, it } from 'vitest'
import {
  applyEdits,
  boundaries,
  eligible,
  point,
  revisedScore,
  type Score,
  type Source,
} from '../../../electron/renderer/vocals/analysis/changes'
import { headroom } from '../../../electron/renderer/compare/listening/levels'
import { readExpression } from '../../../src/library/score/expression'
import type { Phrasing } from '../../../src/library/score/phrasing'

const notes: Phrasing = [
  [0, 200, 69, 62],
  [200, 400, 69, 77],
  [400, 600, 70, 50],
]
const result = new Int32Array([69, 62, 184, 0, 69, 77, 414, 190, 70, 50, 600, 415])
const data: Score = {
  title: '本机',
  format: 'JSON',
  author: '',
  backing: true,
  sheet: {
    phrasing: notes,
    sections: [{ name: '前奏', bars: ['C 1-------'] }],
    nativeKey: 'test',
    expression: notes.map(() => ({
      step: 0.01,
      cents: Array.from({ length: 20 }, (_, i) => i),
      levels: Array(20).fill(1),
      brightness: Array(20).fill(50),
      backingDb: -30,
    })),
  },
}
const edges = boundaries(notes, result)
it('只列出带有多枚示范音的非器乐谱，保留毫秒坐标', () => {
  const row = { data, song: { solo: { demo: [{}] } } } as Source
  expect(eligible(row)).toBe(true)
  for (const sheet of [
    {},
    { phrasing: notes.slice(0, 1) },
    { phrasing: notes, instrumental: true },
  ])
    expect(eligible({ ...row, data: { ...data, sheet } })).toBe(false)
  expect(point(183005)).toBe('3:03.005')
})
it('各交界独立采用，选择相邻两处时不覆盖中间音的另一个端点', () => {
  expect(edges.map((e) => [e.index, e.amount, e.repeated])).toEqual([
    [1, 16, true],
    [2, 15, false],
  ])
  expect(applyEdits(notes, [edges[0]!])[1]).toEqual([190, 400, 69, 77])
  expect(applyEdits(notes, [edges[1]!])[1]).toEqual([200, 414, 69, 77])
  expect(applyEdits(notes, [...edges].reverse())[1]).toEqual([190, 414, 69, 77])
  expect(notes[1]).toEqual([200, 400, 69, 77])
})
it('拒绝长度、音高、力度、范围、交叠和首尾不符的交界结果', () => {
  expect(() => boundaries(notes, result.slice(0, -1))).toThrow()
  for (const [index, value] of [
    [0, 66],
    [1, 63],
    [2, 162],
    [2, 191],
    [3, 5],
    [6, 240],
    [7, 221],
    [10, 590],
  ] as const) {
    const corrupt = result.slice()
    corrupt[index] = value
    expect(() => boundaries(notes, corrupt)).toThrow()
  }
  expect(() => revisedScore(data, notes, [], '空', false)).toThrow()
})
it('另存只改选中的时值，未选曲线、谱面和原数据保持不变', () => {
  const snapshot = structuredClone(data)
  const copy = revisedScore(data, notes, [edges[0]!], '副本', false)
  expect(data).toEqual(snapshot)
  expect(copy.backing).toBe(false)
  expect(copy.sheet.title).toBe('副本')
  expect(copy.sheet.sections).toEqual(snapshot.sheet.sections)
  expect(copy.sheet.nativeKey).toBeUndefined()
  const curves = copy.sheet.expression as unknown[]
  expect(readExpression(curves[0], 184)?.levels.length).toBe(19)
  expect(readExpression(curves[1], 210)?.cents.slice(0, 4)).toEqual([0, 0, 1, 2])
  expect(curves[2]).toEqual((snapshot.sheet.expression as unknown[])[2])
  expect(readExpression(curves[1], 210)?.backingDb).toBe(-30)
})
it('试听对齐时两个琴声和伴奏共享同一峰值缩放，不调整相互响度', () => {
  const a = new Float32Array([1, -1]),
    b = new Float32Array([0.5, -0.5]),
    band = new Float32Array([0.5, 0.5])
  const limit = headroom(a, b, band)
  expect(a[0]! + band[0]!).toBeCloseTo(0.94)
  expect(a[0]!).toBeCloseTo(2 * b[0]!)
  expect(limit.gain).toBeCloseTo(0.94 / 1.5)
  expect(() => headroom(a, b.slice(1))).toThrow()
})
