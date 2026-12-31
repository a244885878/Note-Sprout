import { expect, test } from 'vitest'
import { eighth, notes, totalSlots } from '../../../src/piano/demo/demo'
import {
  idle,
  interrupt,
  playNote,
  position,
  scoreVelocity,
  type Session,
} from '../../../src/piano/session/session'

test('后台中断时保留位置，重复失焦不丢选点，也不会把持键算作练习完成', () => {
  const preview: Session = { mode: 'idle', index: 23 }
  const done: Session = { mode: 'complete', finished: 'demo' }
  expect(interrupt(preview)).toBe(preview)
  expect(interrupt(idle)).toBe(idle)
  expect(interrupt(done)).toBe(done)
  for (const mode of ['demo', 'perform'] as const) {
    expect(interrupt({ mode, index: 23, countIn: 0 })).toEqual(preview)
  }
  const stopped = interrupt({ mode: 'practice', index: 23, heldBy: 'KeyB' })
  expect(interrupt(stopped)).toEqual(preview)
  expect(playNote(stopped, 'KeyB')).toEqual(preview)
})

test('八小节的谱面、键位提示和示范共用同一时间线', () => {
  expect(
    notes
      .slice(0, 23)
      .map(({ key }) => key.label)
      .join(''),
  ).toBe('QETYTEWRYIUTETIOIYREWMQ')
  expect(notes.reduce((sum, note) => sum + note.duration, 0)).toBe(64)
  for (const [index, note] of notes.entries()) {
    for (let i = 0; i < note.duration; i++) {
      const time = (note.start + i + 0.5) * eighth
      expect(position('demo', time)).toEqual({ mode: 'demo', index, countIn: 0 })
      expect(position('perform', time + 8 * eighth)).toEqual({ mode: 'perform', index, countIn: 0 })
    }
  }
})

test('跟谱练习在错音时停留，按对清除错误，最后一个音完成', () => {
  let practice: Session = { mode: 'practice', index: 0 }
  for (const [index, { key }] of notes.entries()) {
    const mistake = playNote(practice, 'KeyQ', key.midi - 1)
    expect(mistake).toEqual({ mode: 'practice', index, mistake: key.midi - 1 })
    expect(playNote(mistake, 'KeyQ', 48)).toEqual({ mode: 'practice', index, mistake: 48 })
    const held = playNote(mistake, 'KeyQ', key.midi)
    expect(held).toEqual({ mode: 'practice', index, heldBy: 'KeyQ' })
    expect(playNote(held, 'pointer2')).toBe(held)
    practice = playNote(held, 'KeyQ')
    if (index < notes.length - 1) expect(practice).toEqual({ mode: 'practice', index: index + 1 })
  }
  expect(practice).toEqual({ mode: 'complete', finished: 'practice' })
  expect(playNote(practice, 'KeyQ', 60)).toBe(practice)
})

test('正式演奏倒数四拍，错音和漏音不改变进度', () => {
  for (let beat = 0; beat < 4; beat++) {
    const count = position('perform', (beat * 2 + 0.1) * eighth)
    expect(count).toEqual({ mode: 'perform', index: 0, countIn: 4 - beat })
    expect(playNote(count, 'KeyQ', 60)).toBe(count)
  }
  const first = position('perform', 8 * eighth)
  expect(first).toEqual({ mode: 'perform', index: 0, countIn: 0 })
  expect(playNote(first, 'KeyQ', 61)).toBe(first)
  expect(playNote(first, 'KeyQ', 60)).toBe(first)
  expect(position('perform', (8 + totalSlots) * eighth)).toEqual({
    mode: 'complete',
    finished: 'perform',
  })
})

test('示范无倒数，结束时不再标出琴键，空闲时不会判错', () => {
  const first = position('demo', -0.03)
  expect(first).toEqual({ mode: 'demo', index: 0, countIn: 0 })
  expect(playNote(first, 'KeyQ', 63)).toBe(first)
  expect(position('demo', totalSlots * eighth)).toEqual({ mode: 'complete', finished: 'demo' })
  expect(playNote(idle, 'KeyQ', 60)).toBe(idle)
})

test('跟谱练习、正式演奏和选音试弹按谱位取力度，同一个键也有轻重变化', () => {
  for (const [index, { key, velocity }] of notes.entries()) {
    expect(scoreVelocity({ mode: 'idle', index }, key.midi)).toBe(velocity)
    expect(scoreVelocity({ mode: 'practice', index }, key.midi)).toBe(velocity)
    expect(scoreVelocity({ mode: 'perform', index, countIn: 0 }, key.midi)).toBe(velocity)
  }
  expect(scoreVelocity({ mode: 'practice', index: 2 }, 67)).toBe(76)
  expect(scoreVelocity({ mode: 'practice', index: 4 }, 67)).toBe(70)
})

test('自由弹奏、非目标键、暂停和预备拍不套用当前音的力度', () => {
  const practice = { mode: 'practice', index: 0 } as const
  const performing = { mode: 'perform', index: 0, countIn: 0 } as const
  expect(scoreVelocity(practice, 61)).toBeUndefined()
  expect(scoreVelocity(performing, 61)).toBeUndefined()
  expect(scoreVelocity(playNote(practice, 'KeyW', 62), 60)).toBe(52)
  const extra: Session[] = [
    idle,
    { ...practice, heldBy: 'KeyQ' },
    { ...performing, countIn: 1 },
    { ...performing, paused: true },
    { mode: 'demo', index: 0, countIn: 0 },
    { mode: 'complete', finished: 'practice' },
  ]
  for (const session of extra) expect(scoreVelocity(session, 60)).toBeUndefined()
})
