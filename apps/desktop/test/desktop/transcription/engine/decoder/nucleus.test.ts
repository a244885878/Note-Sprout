import { it, expect } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

// 两个长脉冲之间插入独立短音。保留背景底噪，起声概率低于常规长音。
// 同时考察毫秒级偏移和帧边界，两个长脉冲的时刻不能随短音变化。
function sample(ms: number, offset: number, key: number, level = 0.48) {
  const t = 650 + offset
  const q = pair(1440, [
    { at: 120, end: 480, key: key - 3 },
    { at: t, end: t + ms, key },
    { at: 960, end: 1350, key: key + 2 },
  ])
  for (const { frames: f } of [q.mix, q.vocal]) {
    const p = f.pcm
    for (let j = Math.round(485 * 22.05); j < Math.round(955 * 22.05); j++)
      if (j / 22.05 < t || j / 22.05 >= t + ms) p[j] = ((j * 1117) % 497) - 249
    const h = f.polyphony.length / 2
    for (let j = 0; j < h / 88; j++) {
      const v = (256 * j) / 22.05
      if (v < 500 || v > 900) continue
      const at = h + j * 88 + key - 21
      if (f.polyphony[at]) f.polyphony[at] = Math.round(level * 255)
    }
    for (let i = 25; i < 45; i++) {
      if (f.syllables[i * 3]! > 0.5) f.syllables[i * 3] = level
    }
  }
  return q
}

it.each([44, 62, 77])('键位 %i 短促却有独立的起声、稳定元音和收声，保留原始时值', (key) => {
  for (const ms of [50, 60])
    for (const offset of [0, 4, 11, 18]) {
      const { notes, decisions } = transcribe(sample(ms, offset, key))
      expect(notes.map((n) => n[2])).toEqual([key - 3, key, key + 2])
      expect(decisions[1]!.shortSupport).toBeGreaterThan(0)
      const [at, end] = notes[1]!
      expect(Math.abs(at - 650 - offset)).toBeLessThanOrEqual(20)
      expect(Math.abs(end - 650 - offset - ms)).toBeLessThanOrEqual(25)
      expect(notes[2]![0]).toBeGreaterThanOrEqual(940)
    }
})

it.each([17, 23, 30])('单个 %i ms 瞬态没有足够的稳定帧，不能获得短音支持', (ms) => {
  for (const offset of [0, 7, 15]) {
    expect(transcribe(sample(ms, offset, 62)).notes.map((n) => n[2])).toEqual([59, 64])
  }
})
it('只有混音里能听见的短促打击，不靠另一轨在主声中重新起音', () => {
  const v = sample(50, 0, 62)
  v.vocal.frames.syllables.fill(0, 3 * 30, 3 * 39)
  expect(transcribe(v).notes.map((n) => n[2])).toEqual([59, 64])
})

it('同一个短元音不能借下一字的起声在中间再落一次', () => {
  for (const skip of [0, 5, 7, 9, 14]) {
    const pulses = Array.from({ length: 6 }, (_, i) => ({
      at: 200 + skip + i * 106,
      end: 267 + skip + i * 106,
      key: i % 2 ? 65 : 62,
    }))
    const { notes } = transcribe(pair(1050, pulses))
    expect(notes.map((n) => n[2])).toEqual(pulses.map((p) => p.key))
    notes.forEach(([at, b], i) => {
      expect(Math.abs(at - pulses[i]!.at)).toBeLessThanOrEqual(20)
      expect(Math.abs(b - pulses[i]!.end)).toBeLessThanOrEqual(20)
    })
  }
})
