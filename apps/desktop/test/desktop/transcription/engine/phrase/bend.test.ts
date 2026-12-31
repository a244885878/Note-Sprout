import { describe, expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

function sweep(head: number, tail: number, held = 0, word = 0, weak = false) {
  const at = 200,
    end = 920,
    key = 61,
    span = 160
  const q = weak
    ? pair(2600, [
        { at, end, key },
        { at: 1000, end: 2450, key: 63 },
      ])
    : pair(1350, [{ at, end, key }])
  const ramp = (d: number) => Math.min(1, Math.max(0, 1 - d / span))
  const hz = (t: number) => key + head * ramp(t - at) + tail * ramp(end - held - t)
  for (const { frames: f } of [q.vocal, q.mix]) {
    let phase = 0
    for (let i = Math.ceil(at * 22.05); i < Math.round(end * 22.05); i++) {
      phase += (2 * Math.PI * 440 * 2 ** ((hz(i / 22.05) - 69) / 12)) / 22050
      f.pcm[i] = Math.round((weak ? 680 : 9500) * Math.sin(phase))
    }
    for (let i = at / 5; i < end / 5; i++) f.world[i] = Math.round(100 * hz(i * 5))
    for (let i = Math.ceil(at / 16); i < Math.ceil(end / 16); i++) f.swift[2 * i] = hz(16 * i)
    const count = f.polyphony.length / 176
    const endFrame = Math.ceil((end * 22.05) / 256)
    f.polyphony.fill(0, 0, endFrame * 88)
    f.polyphony.fill(0, count * 88, (count + endFrame) * 88)
    let previous = 0
    for (let j = 0; j < count; j++) {
      const t = (j * 256) / 22.05
      if (t < at || t >= end) continue
      const center = Math.round(hz(t))
      f.polyphony[j * 88 + center - 21] = 225
      if (center !== previous) f.polyphony[(j + count) * 88 + center - 21] = 214
      previous = center
    }
    if (word) {
      const i = (end - word) / 20
      f.syllables[3 * i] = 0.9
      f.articulation[i] = 2
      f.changes[i] = 1
    }
  }
  return transcribe(q)
}

describe('同一次发音的首尾滑动', () => {
  it('后一个音响亮时不能抹去前一轻声的滑入和滑出', () => {
    const { notes, decisions } = sweep(2.4, -2.4, 0, 0, true)
    expect(notes.map((n) => n[2])).toEqual([61, 63])
    expect(Math.abs(notes[0]![0] - 200)).toBeLessThanOrEqual(25)
    expect(Math.abs(notes[0]![1] - 920)).toBeLessThanOrEqual(25)
    expect(decisions[0]!.landingMs).toBeGreaterThan(0)
    expect(decisions[0]!.releaseMs).toBeGreaterThan(0)
  })
  it.each([-2.4, 2.4])('末尾滑过 %d 个半音后停唱，没有新增一次发音', (tail) => {
    const { notes, decisions } = sweep(0, tail)
    expect(notes.map((n) => n[2])).toEqual([61])
    expect(notes[0]![1]).toBeGreaterThanOrEqual(890)
    expect(decisions[0]!.releaseMs).toBeGreaterThan(0)
  })
  it.each([-2.45, 2.45])('从偏差 %d 个半音滑入，稳定后滑出，按中间持续发声定键', (delta) => {
    const { notes } = sweep(delta, -delta)
    expect(notes.map((n) => n[2])).toEqual([61])
    expect(Math.abs(notes[0]![0] - 200)).toBeLessThanOrEqual(20)
    expect(Math.abs(notes[0]![1] - 920)).toBeLessThanOrEqual(25)
  })
  it('末尾在另一键站稳后才停唱，保留最后一个音', () => {
    expect(sweep(0, 2, 170).notes.map((n) => n[2])).toEqual([61, 63])
  })
  it.each([40, 60, 80, 100, 120, 140, 160])(
    '收尾前 %i ms 有独立发声，不能凭音高连续抹去末字',
    (word) => {
      for (const sign of [-1, 1]) {
        const { notes } = sweep(0, 2.4 * sign, 0, word)
        expect(notes.map((n) => n[2])).toEqual([61, 61 + 2 * sign])
        expect(notes[1]![1]).toBeGreaterThanOrEqual(900)
      }
    },
  )
})
