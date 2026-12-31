import { expect, it } from 'vitest'
import { compareLead, type ShiftCheck } from './lead'

const input: ShiftCheck = {
  length: 10240,
  added: 4000,
  original: [
    [200, 390, 50],
    [4760, 5110, 70],
    [8000, 8160, 70],
  ],
  padded: [
    [4200, 4390, 50],
    [8760, 9110, 70],
    [12000, 12160, 70],
  ],
}

it('只补静音和改变分窗原点时不改变参照，区分两次分窗的接缝', () => {
  const r = compareLead(input, 6000)
  expect(r.all).toMatchObject({ correct: 3, wrong: 0, missing: 0, extra: 0, f1: 1 })
  expect(r.seam).toMatchObject({ correct: 1 })
  expect(r.body).toMatchObject({ correct: 2 })
  expect(input.original[0]![0]).toBe(200)
  expect(input.padded[0]![0]).toBe(4200)
})

it('接缝两侧仍然一对一就近配对，切窗前后不能重复计数', () => {
  const r = compareLead(
    {
      ...input,
      original: [
        [5820, 6170, 60],
        [6200, 6380, 63],
      ],
      padded: [
        [9816, 10166, 60],
        [10201, 10377, 64],
      ],
    },
    6000,
  )
  expect(r.seam).toMatchObject({ correct: 1 })
  expect(r.body).toMatchObject({ wrong: 1, extra: 0, missing: 0 })
  expect(r.all.onsetError).toBe(4)
})

it('前置静音的误响单列，起音只早几毫秒的第一音仍按容差配对', () => {
  const r = compareLead({
    ...input,
    original: [[0, 200, 50]],
    padded: [
      [400, 590, 56],
      [3994, 4200, 50],
    ],
  })
  expect(r.all).toMatchObject({ correct: 1, extra: 1, falseSound: 196 })
  expect(r.prefix).toMatchObject({ extra: 1, falseSound: 196 })
  expect(r.seam.f1).toBeNull()
  expect(r.body.correct).toBe(1)
})

it('同一切片位置多次落入两组接缝只算一次，含尚未结束的片尾', () => {
  const r = compareLead(
    {
      length: 6130,
      added: 6000,
      original: [[6010, 6130, 65]],
      padded: [],
    },
    6000,
  )
  expect(r.seam.missing).toBe(1)
  expect(r.all.silentInside).toBe(120)
  expect(r.all.missing).toBe(1)
})

it('拒绝越界、错单位、不完整的时间基准及重叠多声部', () => {
  for (const args of [
    { added: 0 },
    { added: -1 },
    { length: 0 },
    { length: 0.5 },
    { added: 600000 },
    { original: [[Number.EPSILON, 100, 50]] },
    { original: [[1, 1.00000001, 60]] },
    { length: 8130 },
    { padded: [[1, 14300, 60]] },
    {
      original: [
        [1, 30, 60],
        [1, 50, 65],
      ],
    },
  ])
    expect(() => compareLead({ ...input, ...args } as ShiftCheck)).toThrow()
  expect(() => compareLead(input, 10)).toThrow()
})
