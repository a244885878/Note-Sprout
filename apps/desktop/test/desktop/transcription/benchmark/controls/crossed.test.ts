import { expect, it } from 'vitest'
import type { Note } from '../alignment.ts'
import { crossBoundaries } from './crossed.ts'

it('固定同一批起音，不按换入的键位重新配对，也不回填缺失或并列', () => {
  const ref: Note[] = [
    [100, 150, 51],
    [150, 250, 55],
    [300, 400, 57],
    [500, 600, 60],
  ]
  const timing: Note[] = [
    [95, 135, 51],
    [140, 200, 51],
    [300, 400, 57],
    [500, 600, 60],
  ]
  const pitch: Note[] = [
    [95, 135, 53],
    [140, 200, 51],
    [300, 350, 56],
    [350, 400, 57],
  ]
  const result = crossBoundaries(ref, timing, { timing, pitch }, [{ start: 0, end: 700 }])
  expect(result).toEqual({
    expected: 4,
    matched: 4,
    missing: 0,
    extra: 0,
    pitch: {
      timing: { correct: 3, wrong: 1, empty: 0, tied: 0 },
      pitch: { correct: 0, wrong: 2, empty: 1, tied: 1 },
    },
  })
})

it('用预测的时段取键，参照只负责评分，争议起音不进入任何一列', () => {
  const notes: Note[] = [
    [120, 200, 53],
    [300, 350, 54],
    [450, 500, 59],
  ]
  const voice: Note[] = [
    [100, 120, 53],
    [120, 180, 54],
    [240, 510, 59],
  ]
  const visible = [{ start: 0, end: 600, ignore: [[225, 390] as const] }]
  const result = crossBoundaries(
    [
      [100, 120, 54],
      [300, 350, 54],
      [590, 595, 59],
    ],
    notes,
    { voice },
    visible,
  )
  expect(result).toMatchObject({
    expected: 2,
    matched: 1,
    missing: 1,
    extra: 1,
    pitch: { voice: { correct: 1 } },
  })
  expect(() => crossBoundaries([], notes, { wrong: [[9, 2, 60]] }, visible)).toThrow()
})
