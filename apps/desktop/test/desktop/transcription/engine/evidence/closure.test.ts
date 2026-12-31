import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

// 音高估计器将整个区间当作连续发声。只改原始测量波形，考验两个起声之间
// 很短的闭合能否被观察到，不能从已有的音符数倒推。
function repeated(
  key: number,
  kind: 'close' | 'dip' | 'vowel',
  peak = 11500,
  offset = 0,
  depth = 0.92,
  width = 16,
) {
  const line = pair(1290, [{ at: 200, end: 1080, key }])
  const joins = [367, 531, 674, 810, 949].map((t) => t + offset)
  const omega = (2 * Math.PI * 440 * 2 ** ((key - 69) / 12)) / 1000
  for (const { frames } of [line.mix, line.vocal]) {
    const pcm = frames.pcm
    let n = 0
    for (let j = 0; j < pcm.length; j++) {
      const t = j / 22.05
      if (t < 200 || t >= 1080) continue
      if (t >= (joins[n] ?? Infinity)) n++
      const d = Math.min(t - (joins[n - 1] ?? -1200), (joins[n] ?? 2300) - t)
      const phase = t * omega + (kind === 'close' ? n * 1.97 : 0)
      const wave = Math.sin(phase)
      const change = kind === 'vowel' && n % 2
      const timbre = (change ? 0.35 : 1) * wave + (change ? 1 : 0.35) * Math.sin(phase * 3)
      const level =
        kind === 'close'
          ? 0.045 + 0.955 * Math.min(1, Math.max(0, (d - 6) / 9))
          : 1 - (kind === 'dip' ? depth : 0.69) * Math.exp(-((d / width) ** 2))
      pcm[j] = Math.round(peak * level * timbre)
    }
  }
  return { line, joins }
}

it.each([40, 42, 49, 52, 60, 66])('深低谷内周期相位未变，键位 %i 不应被连续敲响', (key) => {
  for (const [depth, width] of [
    [0.97, 16],
    [0.96, 10],
    [0.98, 21],
  ] as const) {
    const { line } = repeated(key, 'dip', 11500, 5, depth, width)
    expect(transcribe(line).notes.map((n) => n[2])).toEqual([key])
  }
})

it.each([42, 49, 57, 63, 70, 78])('短时收声后基频仍停在 %i，须保留每一次再起音', (key) => {
  for (const offset of [0, 5]) {
    const { line, joins } = repeated(key, 'close', 11500, offset)
    const { notes } = transcribe(line)
    expect(notes.map((n) => n[2])).toEqual(Array(6).fill(key))
    joins.forEach((t, i) => expect(Math.abs(notes[i + 1]![0] - t)).toBeLessThanOrEqual(25))
  }
})

it.each([42, 56, 63, 74])('键位 %i 有连续基频、收声和稳定的谱形变化，可换字不换键', (key) => {
  for (const peak of [11500, 2800]) {
    const { line, joins } = repeated(key, 'vowel', peak, 5)
    const { notes } = transcribe(line)
    expect(notes.map((n) => n[2])).toEqual(Array(6).fill(key))
    joins.forEach((t, i) => expect(Math.abs(notes[i + 1]![0] - t)).toBeLessThanOrEqual(25))
  }
})

it.each([40, 42, 56, 63, 74])('键位 %i 只发生响度起伏，不能凭低谷把长音切开', (key) => {
  for (const peak of [11500, 2800]) {
    const { line } = repeated(key, 'dip', peak, 5)
    const { notes } = transcribe(line)
    expect(notes.map((n) => n[2])).toEqual([key])
  }
})
