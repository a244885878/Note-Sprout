import { expect, it } from 'vitest'
import type { Note } from '../../alignment.ts'
import { edges, restore, samples, verifyShift } from './origin.ts'

it('两种方向分别核对有效样本、零填充和长度，拒绝只改时钟的副本', () => {
  expect(samples).toBe(22)
  const source = Int16Array.from({ length: 64 }, (_, i) => 2 * i - 63)
  const early = new Int16Array(source.length)
  const late = new Int16Array(source.length)
  early.set(source.subarray(samples))
  late.set(source.subarray(0, -samples), samples)
  verifyShift(source, early, 'earlier')
  verifyShift(source, late, 'later')
  expect(() => verifyShift(source, late, 'earlier')).toThrow()
  expect(() => verifyShift(source, source, 'later')).toThrow()
  expect(() => verifyShift(source, early.subarray(1), 'earlier')).toThrow()
  early[early.length - 1] = 1
  late[samples] = 1
  expect(() => verifyShift(source, early, 'earlier')).toThrow()
  expect(() => verifyShift(source, late, 'later')).toThrow()
})

it('只在计分时移回起止点，去掉完全落到零点以前的音', () => {
  const take: Note[] = [
    [0, 1, 60],
    [1, 111, 62],
  ]
  expect(restore(take, 'later')).toEqual([[0, 110, 62]])
  expect(restore(take, 'earlier')).toEqual([
    [1, 2, 60],
    [2, 112, 62],
  ])
  expect(restore([[0, 80, 60]], 'later')).toEqual([[0, 79, 60]])
  expect(take[1]).toEqual([1, 111, 62])
})

it('同一条预测对齐后进了遮蔽区，按失去的起点和连接分别计数', () => {
  const take: Note[] = [
    [100, 180, 61],
    [180, 300, 61],
  ]
  const sections = [{ start: 0, end: 400, ignore: [[10, 100] as const] }]
  expect(edges(take, take, sections, 'later')).toEqual({
    masked: 1,
    beyond: 0,
    other: 0,
    pairs: 1,
    pairsAtMask: 1,
  })
  expect(edges(take, take, sections, 'earlier').pairs).toBe(0)
})

it('共用的起点超过容差会同时失去两对，不归为遮蔽或两次漏弹', () => {
  const ref: Note[] = [
    [0, 110, 60],
    [110, 250, 62],
    [250, 380, 64],
  ]
  const take: Note[] = [
    [0, 160, 60],
    [160, 250, 62],
    [250, 380, 64],
  ]
  expect(edges(ref, take, [{ start: 0, end: 400 }], 'earlier')).toEqual({
    masked: 0,
    beyond: 1,
    other: 0,
    pairs: 2,
    pairsAtMask: 0,
  })
})
