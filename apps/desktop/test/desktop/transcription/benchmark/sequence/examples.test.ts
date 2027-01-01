import { expect, it } from 'vitest'
import { pair } from '../../engine/fixture'
import { examples } from './examples'

it('遮蔽区不生成训练行，跨区延续不伪造起音，同键重起保留', () => {
  const rows: number[][] = []
  examples(
    pair(200),
    'vocal',
    [
      [0, 70, 60],
      [70, 140, 60],
      [150, 160, 65],
    ],
    [
      {
        start: 20,
        end: 180,
        ignore: [
          [40, 60],
          [120, 170],
        ],
      },
    ],
    (row) => rows.push([...row]),
  )
  expect(rows.shift()).toEqual([1, 10, 88, 41, 16])
  expect(rows.map((r) => r.slice(0, 3))).toEqual([
    [1, 60, 0],
    [0, 60, 0],
    [1, 60, 0],
    [0, 60, 1],
    [0, 60, 0],
    [0, 60, 0],
    [0, 60, 0],
    [0, 60, 0],
    [1, 0, 0],
  ])
  for (const r of rows) {
    expect(r.length).toBe(3 + 41 + 88 * 16)
    expect(r[3]).toBe(1)
    expect(r.slice(4).every((x) => x === 0)).toBe(true)
  }
})

it('错误样本不得写出部分训练文件', () => {
  const input = pair(200)
  let written = 0
  const sample = (key: number, end = 200, on = 0) =>
    examples(input, 'paired', [[on, 60, key]], [{ start: 0, end }], () => {
      written++
    })
  for (const key of [0, 20, 109, 127]) expect(() => sample(key)).toThrow()
  expect(() => sample(60, 210)).toThrow()
  expect(() => sample(60, 199)).toThrow()
  expect(() => sample(60, 200, 1)).toThrow()
  expect(written).toBe(0)
  sample(108)
  expect(written).toBe(21)
})
