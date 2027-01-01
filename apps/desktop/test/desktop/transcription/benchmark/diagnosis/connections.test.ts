import { expect, it } from 'vitest'
import type { Note } from '../alignment'
import { diagnose } from './paired'
import type { Excerpt } from '../window'

const reference: Note[] = [
  [100, 230, 60],
  [250, 500, 60],
  [500, 650, 62],
]
const full = [{ start: 0, end: 700 }]
function run(take: Note[], sections: Excerpt[] = full) {
  return diagnose(
    [
      {
        reference,
        tracks: { base: reference, take },
        sections: sections.map((s) => ({ ...s, kind: 'fast' })),
      },
    ],
    'base',
    'take',
  )
}

it('同一处转接只计一次，两个速度分组包含边界，保留同键换字', () => {
  const { before, after } = run(reference).trusted.adjacent
  expect(after).toEqual(before)
  expect(after.rapid).toMatchObject({ total: 2, intact: 2, repeated: 1, repeatedIntact: 1 })
  expect(after.tight).toMatchObject({ total: 1, intact: 1, repeated: 1, repeatedIntact: 1 })
})

it('总数相同也能识别换掉的相邻对，同时按同键与速度分组', () => {
  const sections = [{ start: 0, end: 700, kind: 'fast' }]
  const tracks = { a: reference.slice(0, 2), b: reference.slice(1) }
  const { adjacent } = diagnose([{ reference, sections, tracks }], 'a', 'b').trusted
  expect(adjacent.rapid).toEqual({ retained: 0, lost: 1, recovered: 1, failed: 0 })
  expect(adjacent.tight).toEqual({ retained: 0, lost: 1, recovered: 0, failed: 0 })
  expect(adjacent.repeated).toEqual(adjacent.tight)
  expect(adjacent.runs.longer).toEqual({ retained: 0, lost: 0, recovered: 0, failed: 1 })
})

it('同一时刻在不同录音中分别计数，被遮蔽的连接不参加得失统计', () => {
  const sections = [{ start: 0, end: 700, kind: 'fast', ignore: [[180, 190] as [number, number]] }]
  const a = { reference, sections, tracks: { a: reference, b: reference } }
  const b = { reference, sections, tracks: { a: [], b: [] } }
  const { trusted, all } = diagnose([a, b], 'a', 'b')
  expect(trusted.adjacent.rapid).toEqual({ retained: 1, lost: 0, recovered: 0, failed: 1 })
  expect(all.adjacent.rapid).toEqual({ retained: 2, lost: 0, recovered: 0, failed: 2 })
  expect(trusted.adjacent.repeated).toEqual({ retained: 0, lost: 0, recovered: 0, failed: 0 })
  expect(trusted.adjacent.runs.isolated).toEqual(trusted.adjacent.rapid)
  expect(all.adjacent.runs.longer).toEqual({ retained: 1, recovered: 0, lost: 0, failed: 1 })
})

it('按最长连续参照片段逐串核对，丢失的整串和新找回的两音分别统计', () => {
  const more: Note[] = [...reference, [1200, 1300, 63], [1300, 1430, 62]]
  const { trusted } = diagnose(
    [
      {
        reference: more,
        sections: [{ start: 0, end: 1500, kind: 'fast' }],
        tracks: { a: reference, b: more.slice(1) },
      },
    ],
    'a',
    'b',
  )
  expect(trusted.adjacent.runs.isolated).toEqual({ retained: 0, recovered: 1, lost: 0, failed: 0 })
  expect(trusted.adjacent.runs.longer).toEqual({ retained: 0, recovered: 0, lost: 1, failed: 0 })
})

it('两侧都命中也要检查中间多音和断连', () => {
  const { trusted } = run([
    [100, 170, 60],
    [170, 215, 73],
    [250, 410, 60],
    [500, 650, 62],
  ])
  expect(trusted.after.correct).toBe(3)
  expect(trusted.adjacent.after.rapid).toMatchObject({ inserted: 1, interrupted: 1, intact: 0 })
  expect(trusted.adjacent.after.tight.repeatedIntact).toBe(0)
})

it('一个漏音会影响相邻两对，错键不能计作连续换字', () => {
  expect(
    run([
      [100, 500, 60],
      [500, 650, 62],
    ]).trusted.adjacent.after.rapid.missing,
  ).toBe(2)
  expect(
    run([
      [100, 250, 60],
      [250, 500, 61],
      [500, 650, 62],
    ]).trusted.adjacent.after.rapid.wrong,
  ).toBe(2)
})
it('相邻窗不截断，遮蔽、选段空白、不同录音不能拼成连续音', () => {
  expect(
    run(reference, [
      { start: 0, end: 250 },
      { start: 250, end: 700 },
    ]).trusted.adjacent.after.rapid.total,
  ).toBe(2)
  const split = run(reference, [{ ...full[0]!, ignore: [[180, 190]] }])
  expect(split.trusted.adjacent.after.rapid.total).toBe(1)
  expect(split.all.adjacent.after.rapid.total).toBe(2)
  expect(
    run(reference, [
      { start: 0, end: 180 },
      { start: 190, end: 700 },
    ]).all.adjacent.after.rapid.total,
  ).toBe(1)
  const items = reference.map((note) => ({
    reference: [note],
    tracks: { a: [note], b: [note] },
    sections: [{ start: 0, end: 700, kind: 'fast' }],
  }))
  expect(diagnose(items, 'a', 'b').all.adjacent.after.rapid.total).toBe(0)
})
it('不把已标注的换气或长音当作密集换字', () => {
  const notes: Note[] = [
    [100, 200, 65],
    [221, 500, 67],
    [501, 700, 68],
  ]
  const groups = diagnose(
    [
      {
        reference: notes,
        tracks: { base: notes, take: notes },
        sections: [{ start: 0, end: 750, kind: 'fast' }],
      },
    ],
    'base',
    'take',
  )
  expect(groups.trusted.adjacent.after.rapid.total).toBe(0)
})
