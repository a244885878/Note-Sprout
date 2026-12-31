import { expect, test } from 'vitest'
import { compileScore, type Bar } from '../../../src/library/score/score'
import { performanceScore } from '../../../src/library/score/performanceScore'
import { applyRange, guideNotes, transpose } from '../../../src/piano/demo/fingering'
import {
  position,
  playNote,
  scoreTarget,
  scoreVelocity,
  type Session,
} from '../../../src/piano/session/session'

const bar: Bar = [
  [60, null, null, null, 65, null, null, null],
  [70, 80],
]
const raw = compileScore([bar, bar], 120, [
  [60, 150, 60, 76],
  [160, 235, 64, 80],
  [350, 500, 67, 55],
  [1850, 2350, 69, 95],
  [2850, 3850, 69, 77],
])
const score = applyRange(performanceScore(raw), 0)
test('逐音跟练允许下一指先落键，松旧键不跳音，错键、同键和真正休止仍要等', () => {
  const piece = performanceScore(
    compileScore([bar, bar], 120, [
      [0, 300, 60, 62],
      [310, 570, 64, 76],
      [570, 1000, 64, 52],
      [1300, 2210, 67, 80],
      [2290, 2700, 69, 85],
    ]),
  )
  const [a, b, c, d, e] = piece.notes.filter((n) => !n.rest && !n.tied)
  const held = playNote({ mode: 'practice', index: a!.index }, 'A', 60, piece)
  expect(playNote(held, 'B', 67, piece)).toBe(held)
  expect(playNote(held, 'A', 64, piece)).toBe(held)
  const joined = playNote(held, 'B', 64, piece)
  expect(joined).toEqual({ mode: 'practice', index: b!.index, heldBy: 'B' })
  expect(playNote(joined, 'A', undefined, piece)).toBe(joined)
  expect(playNote(joined, 'C', 64, piece)).toBe(joined)
  const repeat = playNote(joined, 'B', undefined, piece)
  expect(repeat).toEqual({ mode: 'practice', index: c!.index })
  const beforeRest = playNote(repeat, 'B', 64, piece)
  expect(playNote(beforeRest, 'D', 67, piece)).toBe(beforeRest)
  const cross = playNote(playNote(beforeRest, 'B', undefined, piece), 'D', 67, piece)
  expect(cross).toMatchObject({ index: d!.index })
  const last = playNote(cross, 'E', 69, piece)
  expect(last).toEqual({ mode: 'practice', index: e!.index, heldBy: 'E' })
  expect(playNote(last, 'D', undefined, piece)).toBe(last)
  expect(playNote(last, 'E', undefined, piece)).toEqual({ mode: 'complete', finished: 'practice' })
  const grid = compileScore([bar], 120)
  expect(playNote(held, 'B', 65, grid)).toBe(held)
})
test('弹唱跟练在自动延音的前奏中可以接指，重复键、休止和普通伴奏仍应先松手', () => {
  const backing = compileScore(
    [
      [
        [60, 64, 64, 0, 67, 69, 72, null],
        [60, 77, 59, 40, 75, 59, 68],
      ],
    ],
    120,
  )
  const intro = { ...backing, pianoPedal: [0.16, 0.006, 0.25, 0, 0, 0, 0] }
  const held = playNote({ mode: 'practice', index: 0 }, 'A', 60, intro)
  expect(playNote(held, 'B', 64, backing)).toBe(held)
  expect(playNote(held, 'B', 65, intro)).toBe(held)
  const joined = playNote(held, 'B', 64, intro)
  expect(joined).toEqual({ mode: 'practice', index: 1, heldBy: 'B' })
  expect(playNote(joined, 'A', undefined, intro)).toBe(joined)
  expect(playNote(joined, 'C', 64, intro)).toBe(joined)
  const again = playNote(playNote(joined, 'B', undefined, intro), 'B', 64, intro)
  expect(playNote(again, 'C', 67, intro)).toBe(again)
  const verse = playNote(playNote(again, 'B', undefined, intro), 'C', 67, intro)
  expect(verse).toMatchObject({ index: 4 })
  expect(playNote(verse, 'D', 69, intro)).toBe(verse)
})
test('正式演奏仅相邻同音高在边界附近沿用谱面力度，包含短休止和跨线延音', () => {
  const target = (seconds: number, midi: number, speed = 1) => {
    const state = position('perform', 2 + seconds, 0, score)
    return scoreTarget(state, midi, score, seconds, speed)
  }
  expect(target(0.14, 64)).toMatchObject({ velocity: 80, start: 0.64 })
  expect(target(0.17, 60)?.velocity).toBe(76)
  expect(target(0.155, 60)?.velocity).toBe(76)
  expect(target(0.155, 64)?.velocity).toBe(80)
  // 跨线后读到的是原击键，按它的起音才能找到表情与实录钢琴。
  expect(target(2.02, 69)).toMatchObject({ start: 7.4, seconds: 0.5, tied: false, velocity: 95 })
  expect(target(2.37, 69)?.velocity).toBe(95)
  expect(target(2.82, 69)?.velocity).toBe(77)
  expect(target(0.14, 63)).toBeUndefined()
  expect(target(0.14, 67)).toBeUndefined()
  expect(target(0.21, 60)).toBeUndefined()
  expect(target(0.29, 67)).toBeUndefined()
  expect(target(2.6, 69)).toBeUndefined()
  expect(target(2.82, 69, 0.5)).toBeUndefined()
  expect(target(2.83, 69, 0.5)?.velocity).toBe(77)
})
test('延音跨过多条小节线仍回到同一个字头，同键再次落下则使用新表情', () => {
  const long = performanceScore(
    compileScore([bar, bar, bar], 120, [
      [1990, 4090, 60, 62],
      [4100, 4330, 60, 91],
    ]),
  )
  const target = (t: number) => scoreTarget(position('perform', 2 + t, 0, long), 60, long, t)
  expect(target(2.01)?.start).toBeCloseTo(1.99 / long.eighth)
  expect(target(4.01)).toBe(target(1.999))
  expect(target(4.06)?.velocity).toBe(91)
  expect(target(4.32)?.velocity).toBe(91)
})
test('连续同键提前落下按下一次的力度，倒数、暂停和跟练都不借用相邻音', () => {
  const repeated = performanceScore(
    compileScore([bar], 120, [
      [0, 300, 60, 86],
      [300, 600, 60, 43],
      [600, 800, 64, 70],
    ]),
  )
  const state = { mode: 'perform', index: 0, countIn: 0 } as const
  expect(scoreTarget(state, 60, repeated, 0.23)?.velocity).toBe(86)
  expect(scoreTarget(state, 60, repeated, 0.28)?.velocity).toBe(43)
  expect(scoreTarget({ ...state, paused: true }, 60, repeated, 0.28)).toBeUndefined()
  expect(scoreTarget({ ...state, countIn: 1 }, 60, repeated, 0.28)).toBeUndefined()
  expect(playNote(state, 'A', 60, repeated)).toBe(state)
  const practice = { mode: 'practice', index: 1 } as const
  expect(scoreTarget(practice, 64, repeated, 0.58)).toBeUndefined()
  expect(playNote(practice, 'A', 64, repeated)).toMatchObject({ mistake: 64, index: 1 })
})
test('独立运行时视图保留同格经过音、休止和跨小节延音，不改变转谱工具的格子', () => {
  expect(raw.notes.map((n) => n.start)).toEqual([0, 4, 8, 12])
  expect(performanceScore(score)).toBe(score)
  const grid = compileScore([bar], 120)
  expect(performanceScore(grid)).toBe(grid)
  expect(score.notes.filter((n) => !n.rest && !n.tied).map((n) => n.key.midi)).toEqual([
    60, 64, 67, 69, 69,
  ])
  expect(score.measures[1]![0]).toMatchObject({ tied: true, start: 8, key: { midi: 69 } })
  const up = performanceScore(transpose(raw, 1))
  expect(up.notes.filter((n) => !n.rest && !n.tied).map((n) => n.key.midi)).toEqual([
    72, 76, 79, 81, 81,
  ])
})
test('示范、正式演奏与跟谱共用毫秒级目标音，弱起或间隙没有误按提示', () => {
  for (const mode of ['demo', 'perform'] as const) {
    for (const [time, midi, velocity] of [
      [0, 0, 0],
      [0.06, 60, 76],
      [0.155, 0, 0],
      [0.16, 64, 80],
      [0.35, 67, 55],
      [1.85, 69, 95],
      [2.2, 69, 95],
      [2.36, 0, 0],
      [2.86, 69, 77],
    ] as const) {
      const state = position(mode, time + (mode === 'demo' ? 0 : 2), 0, score)
      if (state.mode === 'complete') throw Error()
      const { note } = guideNotes(score, state, state.index)
      expect(note.rest ? 0 : note.key.midi).toBe(midi)
      if (mode === 'perform') expect(scoreVelocity(state, midi, score)).toBe(velocity || undefined)
    }
  }
  const start = score.notes.find((n) => n.key.midi === 64)!
  expect(position('perform', 0, start.start, score)).toMatchObject({
    index: start.index,
    countIn: 4,
  })
  expect(position('perform', 2.02, start.start, score)).toMatchObject({
    index: start.index,
    countIn: 0,
  })
  expect(position('perform', 2.2, start.start, score)).toMatchObject({
    index: score.nextNote(start.index)!.index,
  })
})
test('练习遇跨小节延音只按一次，下一次同音咬字仍独立，错音不推进', () => {
  let state: Session = { mode: 'practice', index: score.nextNote(-1)!.index }
  for (const note of score.demo!) {
    if (state.mode !== 'practice') throw Error()
    const target = score.notes[state.index]!
    expect(target.start * score.eighth).toBeCloseTo(note.start)
    expect(target.duration * score.eighth).toBeCloseTo(note.seconds)
    expect(playNote(state, 'bad', note.midi + 1, score)).toMatchObject({
      index: target.index,
      mistake: note.midi + 1,
    })
    state = playNote(state, 'right', note.midi, score)
    expect(state).toMatchObject({ heldBy: 'right' })
    state = playNote(state, 'right', undefined, score)
  }
  expect(state).toEqual({ mode: 'complete', finished: 'practice' })
})
