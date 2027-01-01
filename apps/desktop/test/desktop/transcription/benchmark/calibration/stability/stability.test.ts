import { expect, it } from 'vitest'
import type { Note } from '../../alignment.ts'
import { folds } from './folds.ts'
import { stability } from './compare.ts'

it('每首单独留出，再与其余每首成对留出，两首共用同一次拟合', () => {
  let count = 0
  const all = [1, 2, 3, 4]
  const rows = folds(all, (train) => ({ train, id: ++count }))
  expect(count).toBe(10)
  for (const [i, list] of rows.entries()) {
    const others = all.filter((_, j) => i !== j)
    expect(list[0]!.train).toEqual(others)
    expect(list).toHaveLength(4)
    for (const [j, k] of others.entries()) {
      const model = list[1 + j]!
      expect(model.train).toEqual(others.filter((t) => t !== k))
      expect(rows[k - 1]!.includes(model)).toBe(true)
    }
  }
  expect(() => folds([1, 2], (a) => a)).toThrow()
})

const ref: Note[] = [
  [0, 120, 60],
  [120, 240, 60],
  [240, 400, 62],
  [700, 880, 65],
  [880, 1080, 63],
]
const section = [{ start: 0, end: 1080 }]

it('两次总数相同但失分位置相反，不能计成稳定命中', () => {
  const a = ref.slice(1)
  const b = ref.filter((_, i) => i !== 2)
  const x = stability(ref, section, a, [ref, a, b])
  expect(x.pairs.retained).toEqual([0, 1, 1])
  expect(x.pairs.recovered).toEqual([0, 1, 0])
  expect(x.onsets.retained).toEqual([0, 1, 3])
  expect(x.repeated.recovered).toEqual([0, 1, 0])
  expect(x.tight.retained).toEqual([0, 1, 0])
  expect(x.runs.recovered).toEqual([1, 0, 0])
})

it('遮蔽区会切断整串，错误键位和插音不会被当成命中', () => {
  const wrong: Note[] = ref.map((q, i) => (i === 2 ? [240, 400, 63] : q))
  const extra: Note[] = [...ref.slice(0, 3), [700, 780, 65], [780, 880, 64], ref[4]!]
  const w = [{ start: 0, end: 1080, ignore: [[110, 120] as const] }]
  const x = stability(ref, w, ref, [wrong, extra, ref])
  expect(x.pairs.lost).toEqual([0, 0, 1])
  expect(x.pairs.retained).toEqual([0, 1, 0])
  expect(x.runs.retained).toEqual([0, 0, 0])
  expect(x.onsets.lost).toEqual([0, 0, 1])
  expect(() => stability(ref, section, ref, [wrong])).toThrow()
})
