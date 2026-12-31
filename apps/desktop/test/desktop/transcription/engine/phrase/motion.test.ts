import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

function slide(endKey: number, duration: number, plateau = 0, syllable = false) {
  const x = pair(2050, [{ at: 180, end: 1830, key: 60 }])
  const from = 620
  function pitch(t: number) {
    const dt = t - from
    const mid = (duration - plateau) / 2
    const ramp = dt < mid ? dt : dt < mid + plateau ? mid : dt - plateau
    return 60 + (endKey - 60) * Math.min(1, Math.max(0, ramp / (duration - plateau)))
  }
  for (const { frames: f } of [x.vocal, x.mix]) {
    let phase = 0
    for (let i = 0; i < f.pcm.length; i++) {
      const t = i / 22.05
      if (t < 180 || t >= 1830) continue
      phase += (2 * Math.PI * 440 * 2 ** ((pitch(t) - 69) / 12)) / 22050
      f.pcm[i] = Math.round(12000 * Math.sin(phase))
    }
    for (let i = 0; i < f.world.length; i++)
      if (f.world[i]) f.world[i] = Math.round(100 * pitch(i * 5))
    for (let i = 0; i < f.swift.length / 2; i++) if (f.swift[2 * i]) f.swift[2 * i] = pitch(i * 16)
    const channels = f.polyphony.length / 2
    f.polyphony.fill(0, 0, channels)
    for (let i = 0; i < channels / 88; i++) {
      const t = (i * 256) / 22.05
      if (t >= 180 && t < 1830) f.polyphony[i * 88 + Math.round(pitch(t)) - 21] = 207
    }
    if (syllable) {
      const j = Math.round((from + duration / 2) / 20)
      f.syllables[3 * j] = 0.94
      f.changes[j] = 1
      f.articulation[j] = 2
      const t = Math.round((j * 20 * 22.05) / 256)
      f.polyphony[channels + t * 88 + Math.round(pitch(j * 20)) - 21] = 235
    }
  }
  return x
}

it.each([
  [64, 215],
  [64, 450],
  [55, 245],
  [66, 540],
] as const)('连续滑向 %i、历时 %i ms 的过程不逐个弹经过键', (key, ms) => {
  const { notes } = transcribe(slide(key, ms))
  expect(notes.map((n) => n[2])).toEqual([60, key])
  expect(notes[1]![0] - notes[0]![1]).toBeLessThanOrEqual(20)
})
it('中段存在独立的短平台，不能因为左右方向相同而吞掉', () => {
  const { notes } = transcribe(slide(64, 235, 95))
  expect(notes.map((n) => n[2])).toEqual([60, 62, 64])
})
it('滑动中有独立舌音和键位起声时保留中间那一次发音', () => {
  const { notes } = transcribe(slide(64, 330, 35, true))
  expect(notes.map((n) => n[2])).toEqual([60, 62, 64])
})
