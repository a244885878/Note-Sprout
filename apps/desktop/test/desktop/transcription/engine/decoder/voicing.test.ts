import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

it.each([48, 64, 76])('清楚但相对弱约 25 dB 的短元音应在键位 %i 单独落音', (key) => {
  const x = pair(1620, [
    { at: 120, end: 635, key: key - 3 },
    { at: 740, end: 966, key, peak: 680 },
    { at: 1090, end: 1470, key: key + 2 },
  ])
  const { notes } = transcribe(x)
  expect(notes.map((n) => n[2])).toEqual([key - 3, key, key + 2])
  expect(Math.abs(notes[1]![0] - 740)).toBeLessThanOrEqual(30)
  expect(notes[1]![3]).toBeLessThan(notes[0]![3])
})

it('伴奏在唱而残差只有低电平串音时不抬高噪声', () => {
  const lead = [
    { at: 120, end: 635, key: 56 },
    { at: 740, end: 966, key: 61, peak: 680 },
    { at: 1090, end: 1470, key: 58 },
  ]
  const x = pair(
    1620,
    lead,
    lead.map((p) => ({ ...p, peak: 10000 })),
  )
  x.vocal.frames.syllables.fill(0, 35 * 3, 51 * 3)
  const { notes } = transcribe(x)
  expect(notes.map((n) => n[2])).toEqual([56, 58])
})

it('句中带发声的 180 ms 发音转接可接到下一音，转为停唱则保留休止', () => {
  const x = pair(1500, [
    { at: 150, end: 710, key: 52 },
    { at: 710, end: 1210, key: 57 },
  ])
  for (const { frames: f } of [x.vocal, x.mix]) {
    f.swift.fill(0, 2 * Math.ceil(530 / 16), 2 * Math.ceil(710 / 16))
    f.world.fill(0, 106, 142)
    f.polyphony.fill(0, Math.round((530 * 22.05) / 256) * 88, Math.round((710 * 22.05) / 256) * 88)
  }
  const joined = transcribe(x)
  expect(joined.notes.map((n) => n[2])).toEqual([52, 57])
  expect(joined.notes[1]![0] - joined.notes[0]![1]).toBeLessThanOrEqual(25)
  expect(joined.decisions[0]!.transitionMs).toBeGreaterThan(140)
  for (const { frames: f } of [x.vocal, x.mix]) f.syllables.fill(0, 27 * 3, 35 * 3)
  const gap = transcribe(x)
  expect(gap.notes[1]![0] - gap.notes[0]![1]).toBeGreaterThan(110)
})
