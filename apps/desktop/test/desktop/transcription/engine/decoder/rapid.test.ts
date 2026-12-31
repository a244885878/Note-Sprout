import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

it.each([46, 57, 64, 69, 80])(
  '相邻六次短促同音在键位 %i 各有清楚的起声和静音，不能只保留隔次起音',
  (key) => {
    const pulses = Array.from({ length: 6 }, (_, i) => ({
      at: 200 + i * 100,
      end: 280 + i * 100,
      key,
    }))
    const r = transcribe(pair(1100, pulses))
    expect(r.notes.map((n) => n[2])).toEqual(pulses.map((p) => p.key))
    r.notes.forEach((n, i) => expect(Math.abs(n[0] - pulses[i]!.at)).toBeLessThanOrEqual(20))
  },
)
it.each([14, 16, 20])('六个短同音之间有 %i ms 静音，不能随录音起点的毫秒数增减次数', (gap) => {
  for (const key of [46, 64, 80])
    for (let offset = 0; offset < 10; offset++) {
      const pulses = Array.from({ length: 6 }, (_, j) => ({
        at: 200 + offset + j * 100,
        end: 300 + offset + j * 100 - gap,
        key,
      }))
      const { notes } = transcribe(pair(1100, pulses))
      expect(
        notes.map((n) => n[2]),
        `key=${key}, offset=${offset}`,
      ).toEqual(pulses.map((p) => p.key))
      notes.forEach((n, i) => expect(Math.abs(n[0] - pulses[i]!.at)).toBeLessThanOrEqual(20))
    }
})
it('只有一次采样缺口，未见第二个音节和重起，不把长音拆开', () => {
  const q = pair(1100, [{ at: 200, end: 900, key: 55 }])
  for (const { frames } of [q.mix, q.vocal]) {
    frames.pcm.fill(0, Math.round(541 * 22.05), Math.round(550 * 22.05))
  }
  expect(transcribe(q).notes.map((n) => n[2])).toEqual([55])
})
it.each([40, 50, 70])('实测 %i ms 的短换气应在时值上保留空隙', (pause) => {
  const pulses = [
    { at: 150, end: 520, key: 64 },
    { at: 520 + pause, end: 900, key: 64 },
  ]
  const { notes } = transcribe(pair(1200, pulses))
  expect(notes).toHaveLength(2)
  expect(notes[1]![0] - notes[0]![1]).toBeGreaterThanOrEqual(pause - 20)
})
it('反复的测量尖峰不把没有换字、没有静音的长音变成连击', () => {
  const input = pair(1330, [{ at: 200, end: 1080, key: 62 }])
  for (const { frames: f } of [input.mix, input.vocal]) {
    for (let t = 300; t < 1080; t += 100) {
      const j = Math.round((t * 22.05) / 256)
      f.polyphony[f.polyphony.length / 2 + j * 88 + 41] = 235
      f.syllables[(t / 20) * 3] = 0.82
    }
  }
  expect(transcribe(input).notes.map((n) => n[2])).toEqual([62])
})
