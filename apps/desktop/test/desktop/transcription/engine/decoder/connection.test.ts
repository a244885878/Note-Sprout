import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

it('换字间的导音暂时测不到键位，有音量和持续发声时保留连贯时值', () => {
  const input = pair(1500, [
    { at: 150, end: 650, key: 55 },
    { at: 650, end: 1050, key: 65 },
  ])
  for (const { frames: f } of [input.vocal, input.mix]) {
    f.swift.fill(0, 2 * Math.ceil(545 / 16), 2 * Math.ceil(650 / 16))
    f.world.fill(0, 109, 130)
    f.polyphony.fill(0, Math.round((545 * 22.05) / 256) * 88, Math.round((650 * 22.05) / 256) * 88)
  }
  const { notes } = transcribe(input)
  expect(notes.map((n) => n[2])).toEqual([55, 65])
  expect(notes[1]![0] - notes[0]![1]).toBeLessThanOrEqual(30)
  expect(Math.abs(notes[1]![0] - 650)).toBeLessThanOrEqual(20)
})
it('起音证据和能量同时消失的休止，即使短于 120 ms 也不能跨过去', () => {
  const input = pair(1200, [
    { at: 130, end: 460, key: 56 },
    { at: 550, end: 1050, key: 60 },
  ])
  const { notes } = transcribe(input)
  expect(notes).toHaveLength(2)
  expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(55)
})
it('弱声处有持续波形，但长时间没有发声或音高证据时保留真换气', () => {
  const input = pair(1700, [
    { at: 150, end: 585, key: 67 },
    { at: 985, end: 1495, key: 60 },
  ])
  for (const { frames: f } of [input.mix, input.vocal])
    f.pcm.fill(1250, Math.ceil(590 * 22.05), Math.floor(980 * 22.05))
  const { notes } = transcribe(input)
  expect(notes).toHaveLength(2)
  expect(notes[1]![0] - notes[0]![1]).toBeGreaterThan(325)
})
