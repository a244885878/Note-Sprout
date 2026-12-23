import { expect, test } from 'vitest'
import { compileScore, type Bar } from '../../src/library/score'
import { performanceScore } from '../../src/library/performanceScore'
import { applyRange, guideNotes, transpose } from '../../src/piano/fingering'
import { position, playNote, scoreVelocity, type Session } from '../../src/piano/session'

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
