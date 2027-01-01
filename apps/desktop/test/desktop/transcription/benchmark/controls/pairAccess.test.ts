import { expect, it } from 'vitest'
import { pairAccess } from './pairAccess'
import type { Note } from '../alignment'

const ref: Note[] = [
  [100, 180, 61],
  [180, 300, 61],
]
const sections = [{ start: 0, end: 300 }]
const frames = (): number[][] => Array.from({ length: 30 }, () => [])

it('相邻窗口与独立评分使用同一个起音容差，留白处不跨窗', () => {
  const p = frames()
  p[11] = [61]
  p[18] = [61]
  const joint = [
    { start: 0, end: 110 },
    { start: 110, end: 300 },
  ]
  expect(pairAccess(ref, ref, joint, p).intact.ordered).toBe(1)
  expect(
    pairAccess(
      ref,
      ref,
      [
        { start: 0, end: 110 },
        { start: 111, end: 300 },
      ],
      p,
    ).intact.ordered,
  ).toBe(0)
})

it('一个候选帧不能解释两次同键发声，两个不同帧能按顺序覆盖', () => {
  const p = frames()
  p[14] = [61]
  expect(pairAccess(ref, [], sections, p).failed.collision).toBe(1)
  p[15] = [61]
  expect(pairAccess(ref, [], sections, p).failed.ordered).toBe(1)
  expect(pairAccess(ref, ref, sections, p).intact.ordered).toBe(1)
})

it('区分无起点、缺正确键与时间倒序，遮蔽区切断相邻对', () => {
  const p = frames()
  const mixed: Note[] = [ref[0]!, [180, 300, 62]]
  expect(pairAccess(mixed, [], sections, p).failed.missingStart).toBe(1)
  p[13] = [62]
  expect(pairAccess(mixed, [], sections, p).failed.missingKey).toBe(1)
  p[15] = [61]
  expect(pairAccess(mixed, [], sections, p).failed.collision).toBe(1)
  const split = pairAccess(mixed, [], [{ start: 0, end: 300, ignore: [[140, 150]] }], p)
  expect(Object.values(split.failed).every((n) => n === 0)).toBe(true)
  expect(() => pairAccess(ref, [], sections, p.slice(1))).toThrow()
})
