import { expect, test } from 'vitest'
import { keyboardMap } from '@notesprout/music-theory'
import { notes, eighth, measures, pageFor } from '../../src/piano/demo/demo'
import { position } from '../../src/piano/session/session'

test('翻页时按原曲时间定位，不漏首音，平板和电脑调整页宽后仍指向同一个音', () => {
  expect(pageFor(22, 4)).toEqual({ page: 0, first: 0, total: 2 })
  expect(pageFor(23, 4)).toEqual({ page: 1, first: 4, total: 2 })
  expect(pageFor(23, 2)).toEqual({ page: 2, first: 4, total: 4 })
  expect(measures[4]?.[0]?.index).toBe(23)
  for (const [index, note] of notes.entries()) {
    for (const size of [2, 3, 4]) {
      const { first } = pageFor(index, size)
      expect(
        measures
          .slice(first, first + size)
          .flat()
          .some((n) => n.index === index),
      ).toBe(true)
    }
    expect(position('demo', 0, note.start)).toEqual({ mode: 'demo', index, countIn: 0 })
    expect(position('perform', 0, note.start)).toEqual({ mode: 'perform', index, countIn: 4 })
    expect(position('perform', 8 * eighth, note.start)).toEqual({
      mode: 'perform',
      index,
      countIn: 0,
    })
  }
})

test('每个目标音与实际键盘音高、力度和时长一致', () => {
  expect(notes[22]?.octave).toBe(0)
  expect(notes[23]?.octave).toBe(1)
  expect(notes.at(-1)?.octave).toBe(0)
  expect(new Set(notes.map((note) => note.touch)).size).toBe(3)
  for (const note of notes) {
    expect(keyboardMap(note.octave).find((key) => key.code === note.key.code)?.midi).toBe(
      note.key.midi,
    )
    expect(note.seconds).toBeCloseTo((note.duration * 30) / 94)
    expect(note.velocity).toBeGreaterThan(0)
    expect(note.velocity).toBeLessThanOrEqual(127)
  }
})
