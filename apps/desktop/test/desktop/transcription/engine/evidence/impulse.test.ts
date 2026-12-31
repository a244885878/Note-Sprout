import { expect, it } from 'vitest'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe'
import { pair } from '../fixture'

// 模拟模型时间窗把尖峰两侧各展宽 10 ms。两个模型都报告很强的起音和稳定
// 音高，只有波形能区分短冲击和唱得很快的字。保留底噪，不能依赖零样本。
function isolated(ms: number, key: number, offset: number, ramp: number) {
  const at = 550 + offset,
    end = at + ms
  const input = pair(1310, [
    { at: 80, end: 383, key: key - 3 },
    { at: at - 10, end: end + 10, key },
    { at: 851, end: 1224, key: key + 2 },
  ])
  for (const { frames: f } of [input.mix, input.vocal]) {
    let seed = 24861
    for (let i = Math.floor(405 * 22.05); i < Math.ceil(820 * 22.05); i++) {
      const t = i / 22.05
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
      const noise = (seed / 2147483648 - 1) * 245
      const env = ramp ? Math.min((t - at) / ramp, (end - t) / (ramp * 1.5), 1) : 1
      const phase = 2 * Math.PI * (t - at) * 0.001 * 440 * 2 ** ((key - 69) / 12)
      const sample = t >= at && t < end ? 12000 * env * Math.sin(phase) : 0
      f.pcm[i] = Math.round(noise + sample)
    }
  }
  return input
}
it.each([43, 57, 66, 82])('键位 %i 的强起音预测不能把孤立短脉冲扩为一个音符', (key) => {
  for (const offset of [0, 4, 11, 18]) {
    for (const [ms, ramp] of [
      [26, 0],
      [32, 0],
      [36, 6],
    ] as const) {
      const { notes } = transcribe(isolated(ms, key, offset, ramp))
      expect(notes.map((p) => p[2])).toEqual([key - 3, key + 2])
    }
  }
})
it.each([43, 57, 66, 82])('键位 %i 保留短元音和其两侧的音，起声和收声允许渐变', (key) => {
  for (const offset of [0, 7, 14]) {
    for (const [ms, ramp] of [
      [45, 0],
      [50, 6],
      [60, 10],
    ] as const) {
      const { notes } = transcribe(isolated(ms, key, offset, ramp))
      expect(notes.map((p) => p[2])).toEqual([key - 3, key, key + 2])
      expect(Math.abs(notes[1]![0] - 550 - offset)).toBeLessThanOrEqual(20)
      expect(Math.abs(notes[1]![1] - 550 - offset - ms)).toBeLessThanOrEqual(20)
    }
  }
})

it.each([43, 57, 66, 82])('键位 %i 同一元音的两翼很弱，仍按实测周期保留整音', (key) => {
  for (const gain of [0.075, 0.125]) {
    const input = pair(1310, [
      { at: 80, end: 383, key: key - 3 },
      { at: 550, end: 630, key },
      { at: 851, end: 1224, key: key + 2 },
    ])
    for (const { frames } of [input.mix, input.vocal]) {
      for (let j = Math.ceil(550 * 22.05); j < Math.ceil(630 * 22.05); j++) {
        const t = j / 22.05
        if (t < 580 || t >= 600) frames.pcm[j] = Math.round(frames.pcm[j]! * gain)
      }
    }
    const { notes } = transcribe(input)
    expect(notes.map((a) => a[2])).toEqual([key - 3, key, key + 2])
    expect(notes[1]![1] - notes[1]![0]).toBeGreaterThanOrEqual(70)
  }
})

it.each([
  [85, 0.27, 0],
  [85, 0, 0.27],
  [77, 0, 0.27],
  [82, 0, -0.2],
])('键位 %i 偏离键中心或微滑时仍核对弱声两翼和高次谐波', (key, base, drift) => {
  const offset = (t: number) => base + (drift * (t - 552)) / 35
  const start = 517,
    end = 587
  const input = pair(1080, [
    { at: 85, end: 350, key: key - 1 },
    { at: start, end, key },
    { at: 820, end: 1000, key: key + 2 },
  ])
  let seed = 7865
  for (const { frames: f } of [input.vocal, input.mix]) {
    let phase = 0
    for (let i = Math.ceil(375 * 22.05); i < Math.ceil(795 * 22.05); i++) {
      const t = i / 22.05
      phase += (Math.PI * 2 * 440 * 2 ** ((key - 69 + offset(t)) / 12)) / 22050
      const tone =
        0.29 * Math.sin(phase) +
        0.48 * Math.cos(2 * phase) +
        0.36 * Math.sin(3 * phase) +
        0.29 * Math.cos(5 * phase)
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      const level = Math.abs(t - (start + end) / 2) < 11 ? 1 : 0.105
      const sample = t >= start && t < end ? tone * level : 0
      f.pcm[i] = Math.round(sample * 10800 + 110 * (seed / 2147483648 - 1))
    }
    for (let i = 0; i < f.swift.length; i += 2)
      if (f.swift[i] === key) f.swift[i] = key + offset(i * 8)
    for (let i = 0; i < f.world.length; i++)
      if (f.world[i] === key * 100) f.world[i] = Math.round((key + offset(i * 5)) * 100)
  }
  expect(transcribe(input).notes.map((p) => p[2])).toEqual([key - 1, key, key + 2])
})
