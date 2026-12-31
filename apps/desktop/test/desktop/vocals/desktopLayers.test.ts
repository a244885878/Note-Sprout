import { expect, it } from 'vitest'
import { layers } from '../../../electron/renderer/vocals/analysis/layers'
import { applyEdits, changeable } from '../../../electron/renderer/vocals/analysis/changes'
import { soloVoice } from '../../../electron/renderer/vocals/audio/preview'
import type { Phrasing } from '../../../src/library/score/phrasing'

const original: Phrasing = [0, 5000, 10000, 14000, 19000].flatMap((t) =>
  Array.from({ length: 5 }, (_, i): Phrasing[number] => [
    t + i * 300,
    t + (i + 1) * 300,
    i === 2 && !t ? 57 : 69,
    72,
  ]),
)
const rows = (notes: Phrasing, correct = false) =>
  Int32Array.from(notes.flatMap(([a, b, n, v], i) => [correct && i === 2 ? 69 : n, v, b, a]))
it('相似句按相对起音和前后音高匹配，至多三次参照，保留未选择的原音', () => {
  const items = layers(original, rows(original, true))
  expect(items).toHaveLength(1)
  expect(items[0]).toMatchObject({ index: 2, target: 69, key: 57, references: [7, 12, 17] })
  const copy = applyEdits(original, items)
  expect(copy[2]).toEqual([600, 900, 69, 72])
  expect(original[2]?.[2]).toBe(57)
  expect(copy.slice(3)).toEqual(original.slice(3))
})
it('相似片段有异音但没有主线证据时只能复听，不能另存伪修改', () => {
  const items = layers(original, rows(original))
  expect(items).toHaveLength(1)
  expect(changeable(items[0]!)).toBe(false)
  expect(() => applyEdits(original, items)).toThrow()
})
it('不把间隔不足、起音错位或邻音不同的乐句作为参照', () => {
  const short = original
    .slice(0, 10)
    .map(([a, b, k, v], i): Phrasing[number] => [i > 4 ? a - 1100 : a, i > 4 ? b - 1100 : b, k, v])
  expect(layers(short, rows(short))).toHaveLength(0)
  const offset = structuredClone(original.slice(0, 10))
  offset[8]![0] += 170
  expect(layers(offset, rows(offset))).toHaveLength(0)
  offset[8]![0] -= 170
  offset[6]![2]++
  expect(layers(offset, rows(offset))).toHaveLength(0)
  expect(layers(offset, rows(offset, true))[0]?.references).toEqual([])
})
it('拒绝声部检查返回的时间、力度和不允许的音程变化', () => {
  for (const [index, v] of [
    [8, 58],
    [8, 122],
    [9, 60],
    [10, 841],
    [11, 630],
  ] as const) {
    const corrupt = rows(original, true)
    corrupt[index] = v
    expect(() => layers(original, corrupt)).toThrow()
  }
  expect(() => layers(original, new Int32Array(4))).toThrow()
})
it('相似句在同一帧对齐，人声越过曲首或末尾时补静音', () => {
  const input = new Int16Array(22050 * 2)
  input[0] = input[22050] = 12000
  const a = soloVoice(input, -0.25, 24000)
  const b = soloVoice(input, 0.75, 24000)
  expect(a[2 * 12000]).toBeCloseTo(b[2 * 12000]!, 6)
  expect(a[2 * 12000]).toBeGreaterThan(0.2)
  expect(a.slice(0, 2 * 11999).every((x) => x === 0)).toBe(true)
  expect(soloVoice(input, 2, 20).every((x) => x === 0)).toBe(true)
})
