import { describe, expect, it } from 'vitest'
import { onsetOnly, pitchGivenIntervals, proposalAccess } from './parts.ts'
import { compareWindow } from '../window.ts'
import type { Note } from '../alignment.ts'

const excerpt = { start: 0, end: 800 }
describe('起音、音高和候选机会分别测量', () => {
  it('忽略键位时从头匹配，不复用同键优先的结果', () => {
    const ref: Note[] = [
      [100, 130, 60],
      [145, 250, 62],
    ]
    const take: Note[] = [
      [95, 128, 61],
      [140, 241, 60],
    ]
    expect(compareWindow(ref, take, excerpt).correct).toBe(1)
    expect(onsetOnly(ref, take, [excerpt])).toMatchObject({
      hits: 2,
      expected: 2,
      extra: 0,
      missing: 0,
      f1: 1,
      meanOnsetMs: 5,
    })
    expect(onsetOnly(ref, take.slice(1), [excerpt]).hits).toBe(1)
    expect(() => onsetOnly(ref, [[0, 100, 140]], [excerpt])).toThrow()
  })
  it('给定时段只计完整可见的参照，保留空白、错键、并列', () => {
    const ref: Note[] = [
      [0, 100, 50],
      [100, 200, 41],
      [200, 300, 70],
      [300, 400, 60],
      [400, 500, 61],
      [500, 600, 65],
    ]
    const take: Note[] = [
      [0, 20, 52],
      [20, 80, 50],
      [80, 100, 52],
      [100, 140, 41],
      [140, 160, 43],
      [160, 200, 41],
      [200, 250, 70],
      [250, 300, 71],
      [399, 460, 65],
      [500, 600, 65],
    ]
    expect(pitchGivenIntervals(ref, take, [{ ...excerpt, ignore: [[540, 550]] }])).toEqual({
      expected: 5,
      correct: 2,
      wrong: 1,
      tied: 1,
      empty: 1,
    })
  })
  it('只检查本段且未遮蔽的候选，包含起点容差的两端', () => {
    const p: number[][] = Array.from({ length: 80 }, () => [])
    p[5] = [39]
    p[25] = [52]
    p[34] = [57]
    p[50] = [71]
    p[69] = [50]
    const ref: Note[] = [
      [100, 160, 39],
      [200, 300, 52],
      [330, 375, 56],
      [480, 499, 71],
      [590, 640, 70],
      [670, 760, 50],
    ]
    expect(
      proposalAccess(
        ref,
        [[590, 640, 70]],
        [
          {
            ...excerpt,
            ignore: [
              [500, 540],
              [690, 713],
            ],
          },
        ],
        p,
      ),
    ).toEqual({ hits: 1, missedWithKey: 2, missedNoStart: 2, missedOtherKey: 1 })
    expect(() => proposalAccess([], [], [excerpt], p.slice(1))).toThrow()
  })
})
