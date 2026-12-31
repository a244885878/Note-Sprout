import { expect, it } from 'vitest'
import { traceVoice, type Measurements } from '../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../src/library/score/phrasing'

// 用独立的声学探针复现快唱。一次扫频跨过某个键，与唱稳在该键上再走，
// 在粗粒度初稿里可能完全一样。允许正反方向、不同音域、时值与相位。
function signal(
  key: (time: number) => number,
  attacks: number[],
  level: (time: number) => number = () => 1,
): Measurements {
  let phase = 0
  const pcm = Int16Array.from({ length: 22050 }, (_, i) => {
    const t = i / 22.05
    phase += (2 * Math.PI * 440 * 2 ** ((key(t) - 69) / 12)) / 22050
    return Math.round(level(t) * (7800 * Math.sin(phase) + 3200 * Math.sin(2 * phase)))
  })
  const world = Int32Array.from({ length: 200 }, (_, i) => Math.round(key(i * 5) * 100))
  const swift = Float32Array.from({ length: 124 }, (_, i) => (i % 2 ? 0.96 : key((i / 2) * 16)))
  const syllables = Float32Array.from({ length: 153 }, (_, i) => (i % 3 === 2 ? 0.98 : 0.01))
  for (const time of attacks) {
    const frame = Math.round(time / 20)
    syllables[3 * frame] = 0.91
    if (frame > 1) syllables[3 * (frame - 1) + 1] = 0.79
  }
  return { pcm, world, swift, syllables, articulation: new Uint8Array(51) }
}

const trial = (s: Measurements, notes: Phrasing) =>
  traceVoice(s, notes).notes.map(([a, , k]) => [a, k])

it('短音内部的折返杂峰不新增落键，落稳的短音、独立起声与弱短音均保留', () => {
  for (const base of [47, 60, 74]) {
    for (const step of [-5, 3]) {
      const start = 340
      const end = 460
      const score: Phrasing = [
        [180, start, base, 70],
        [start, end, base + step, 64],
        [end, 800, base - 2, 76],
      ]
      const held = (t: number) => (t < start ? base : t < end ? base + step : base - 2)
      const bump = (t: number) => {
        if (t >= end) return base - 2
        return base + step * Math.max(0, 1 - Math.abs(t - 400) / 36)
      }
      const original = score.map(([a, , k]) => [a, k])
      expect(trial(signal(held, [180, end]), score)).toEqual(original)
      expect(
        trial(
          signal(held, [180, start, end], (t) => (t >= start && t < end ? 0.14 : 1)),
          score,
        ),
      ).toEqual(original)
      expect(trial(signal(bump, [180, start, end]), score)).toHaveLength(3)
      expect(trial(signal(bump, [180, end]), score)).toEqual([
        [180, base],
        [end, base - 2],
      ])
    }
  }
})

it('快唱连续滑过中间键不独立敲击，短台阶没有换字也保留', () => {
  for (const sign of [-1, 1]) {
    const notes: Phrasing = [
      [160, 360, 60, 72],
      [360, 480, 60 + sign * 2, 62],
      [480, 820, 60 + sign * 4, 71],
    ]
    const glide = signal((t) => 60 + sign * Math.max(0, Math.min(4, (t - 350) / 32)), [160, 480])
    const step = signal((t) => 60 + sign * (t < 360 ? 0 : t < 480 ? 2 : 4), [160, 480])
    expect(trial(step, notes)).toEqual(notes.map(([a, , k]) => [a, k]))
    expect(trial(glide, notes)).toEqual([
      [160, 60],
      [480, 60 + sign * 4],
    ])
  }
})

it('短句中的单个元音不会因将要收声而重复敲击，换字、真实闭合和声像分歧不合并', () => {
  const score: Phrasing = [
    [200, 380, 65, 69],
    [380, 600, 65, 71],
    [600, 800, 67, 67],
  ]
  const pitch = (t: number) => (t < 600 ? 65 + 0.14 * Math.sin(t / 50) : 67)
  const source = signal(pitch, [200, 600])
  source.syllables[3 * 21 + 1] = 0.73
  source.syllables[3 * 20 + 1] = 0.36
  const before = structuredClone(score)
  const result = traceVoice(source, score)
  expect(score).toEqual(before)
  expect(result.notes).toEqual([[200, 600, 65, 69], score[2]])
  const change = signal(pitch, [200, 380, 600])
  const closure = signal(pitch, [200, 600], (t) => (t > 372 && t < 391 ? 0 : 1))
  const conflict = signal(pitch, [200, 600])
  conflict.direct = { energy: new Float32Array(600).fill(1), swift: signal(() => 71, []).swift }
  for (const signal of [change, closure, conflict])
    expect(trial(signal, score)).toEqual(score.map(([a, , k]) => [a, k]))
})
function evidence(
  activity: (time: number, midi: number) => number,
  strike: (time: number, midi: number) => number = () => 0,
) {
  const frames = Math.ceil(22050 / 256)
  const map = new Uint8Array(2 * 88 * frames)
  for (let i = 0; i < frames; ++i)
    for (let k = 21; k <= 108; k++) {
      const t = (i * 256000) / 22050
      const j = 88 * i + k - 21
      map[j] = Math.round(255 * activity(t, k))
      map[j + frames * 88] = Math.round(255 * strike(t, k))
    }
  return map
}

it('同一个元音里两个音高并存时只跟随主唱，交接、换字和短暂混响不抹音', () => {
  for (const [key, harmony] of [
    [52, 55],
    [74, 69],
    [64, 71],
  ] as const) {
    const line: Phrasing = [
      [140, 320, key, 75],
      [320, 480, harmony, 69],
      [480, 700, key + 2, 83],
    ]
    const center = (t: number) => (t < 320 ? key : t < 480 ? harmony : key + 2)
    const detected = (fade: number) =>
      evidence((t, k) => {
        if (k === key && t >= 140 && t < fade) return 0.77
        if (k === harmony && t > 235 && t < 480) return 0.65
        if (k === key + 2 && t >= 480) return 0.82
        return 0.08
      })
    const held = signal(center, [140, 480])
    const expected = line.map(([a, , k]) => [a, k])
    expect(trial(held, line)).toEqual(expected)
    expect(trial({ ...held, polyphony: detected(340) }, line)).toEqual(expected)
    expect(trial({ ...signal(center, [140, 320, 480]), polyphony: detected(480) }, line)).toEqual(
      expected,
    )
    expect(trial({ ...held, polyphony: detected(480) }, line)).toEqual([
      [140, key],
      [480, key + 2],
    ])
  }
})

it('后半程占主导的元音在字头已经存在时，从实测起点保留它，不保留帮唱的一次多余触键', () => {
  const notes: Phrasing = [
    [140, 300, 57, 70],
    [300, 500, 62, 82],
    [500, 780, 61, 65],
  ]
  const data = signal((t) => (t < 300 ? 57 : t < 500 ? 62 : 61), [140, 500])
  const polyphony = evidence((t, k) => {
    if (k === 62 && t >= 140 && t < 500) return 0.88
    if (k === 57 && t >= 140 && t < 500) return 0.46
    return 0.1
  })
  expect(trial({ ...data, polyphony }, notes)).toEqual([
    [140, 62],
    [500, 61],
  ])
  expect(() => trial({ ...data, polyphony: polyphony.subarray(0, 88) }, notes)).toThrow(
    '人声测量不完整',
  )
})

it('快唱两字之间已收声时给辅音留白，持续的弱音、换气前的滑尾和单路掉帧不剪短', () => {
  const score: Phrasing = [
    [200, 450, 64, 77],
    [460, 670, 69, 72],
    [680, 950, 67, 75],
  ]
  function source(pitched: boolean, weak: boolean, released: boolean) {
    const key = (t: number) => (t < 460 ? 64 : t < 680 ? 69 : 67)
    const inGap = (t: number) => t >= 345 && t < 450
    const data = signal(key, [200, 460, 680], (t) => (weak && inGap(t) ? 0.055 : 1))
    if (!pitched) {
      data.world.fill(0, 69, 90)
      for (let i = 22; i < 28; ++i) data.swift[i * 2 + 1] = 0.12
    }
    if (released) {
      data.syllables[3 * 17 + 1] = 0.89
      for (let k = 18; k <= 22; ++k) data.syllables[k * 3 + 2] = 0.06
    }
    const polyphony = evidence((t, k) => (k === key(t) && (pitched || !inGap(t)) ? 0.77 : 0.05))
    return { ...data, polyphony }
  }
  const partial = source(false, true, true)
  partial.swift.set(source(true, true, true).swift)
  partial.direct = {
    energy: Float32Array.from({ length: 600 }, (_, i) => (i % 3 === 1 ? 0.01 : 1)),
    swift: partial.swift,
  }
  expect(traceVoice(partial, score).notes).toEqual(score)
  const closed = traceVoice(source(false, true, true), score).notes
  expect(closed[0]![1]).toBeGreaterThanOrEqual(345)
  expect(closed[0]![1]).toBeLessThanOrEqual(380)
  expect(closed.slice(1)).toEqual(score.slice(1))
  for (const test of [
    source(true, true, true),
    source(false, false, true),
    source(false, true, false),
  ])
    expect(traceVoice(test, score).notes).toEqual(score)
})

it('同键连唱遇到独立的逐键起音或缺少元音延续证据时，保留第二次落键', () => {
  const score: Phrasing = [
    [200, 380, 65, 69],
    [380, 600, 65, 71],
    [600, 800, 67, 67],
  ]
  const pitch = (t: number) => (t < 600 ? 65 + 0.14 * Math.sin(t / 50) : 67)
  const source = signal(pitch, [200, 600])
  const active = (t: number, k: number) => (k === Math.round(pitch(t)) ? 0.79 : 0.12)
  const expected = score.map(([a, , k]) => [a, k])
  expect(trial({ ...source, polyphony: evidence(active) }, score)).toEqual(expected)
  source.syllables[3 * 21 + 1] = 0.73
  source.syllables[3 * 20 + 1] = 0.36
  const strike = evidence(active, (t, k) => (k === 65 && Math.abs(t - 391) < 18 ? 0.7 : 0.1))
  expect(trial({ ...source, polyphony: strike }, score)).toEqual(expected)
  // 强但平稳的持续概率和相邻键刚好起声都不能冒充本键再起。
  const steady = evidence(active, (t, k) =>
    k === 65 ? 0.57 : k === 64 && Math.abs(t - 390) < 14 ? 0.94 : 0,
  )
  expect(trial({ ...source, polyphony: steady }, score)).toEqual([
    [200, 65],
    [600, 67],
  ])
})

it('帮唱在字尾变强时不抢掉原先唱稳的字头，音素明确换字时不合并', () => {
  const line: Phrasing = [
    [140, 320, 62, 75],
    [320, 500, 66, 69],
    [500, 700, 64, 83],
  ]
  const held = signal((t) => (t < 320 ? 62 : t < 500 ? 66 : 64), [140, 500])
  held.polyphony = evidence((t, k) => {
    if (k === 62) return t < 320 ? 0.72 : 0.6
    if (k === 66) return t < 320 ? 0.74 : 0.94
    return 0.05
  })
  // 分离后两个音同时存在。第二个参考音高在交界处发生冲突。
  held.world.fill(6200, 64, 100)
  expect(trial(held, line)).toEqual([
    [140, 62],
    [500, 64],
  ])
  held.articulation![16] = 2
  expect(trial(held, line)).toEqual(line.map(([a, , k]) => [a, k]))
})

it('两路基频和逐键起声均支持的新音，不能因前一个键余音较响而合并', () => {
  const line: Phrasing = [
    [140, 320, 52, 75],
    [320, 480, 55, 69],
    [480, 700, 54, 83],
  ]
  const center = (t: number) => (t < 320 ? 52 : t < 480 ? 55 : 54)
  const source = signal(center, [140, 480])
  const energy = Float32Array.from({ length: 600 }, (_, i) => (i % 3 === 1 ? 0.01 : 1))
  source.direct = { energy, swift: source.swift }
  source.polyphony = evidence(
    (t, k) =>
      k === 52 && t >= 140 && t < 480 ? 0.77 : k === 55 && t >= 320 && t < 480 ? 0.72 : 0.08,
    (t, k) => (k === 55 && Math.abs(t - 320) < 20 ? 0.9 : 0.05),
  )
  expect(trial(source, line)).toEqual(line.map(([a, , k]) => [a, k]))
})

it('同键的独立再起先于持续元音合并进行核对', () => {
  const line: Phrasing = [
    [200, 380, 65, 69],
    [380, 600, 65, 71],
    [600, 800, 67, 67],
  ]
  for (const length of [110, 180]) {
    const start = 380 - length
    line[0]![0] = start
    const source = signal((t) => (t < 600 ? 65 : 67), [start, 600])
    source.articulation![19] = 1
    source.polyphony = evidence(
      (_, k) => (k === 65 ? 0.7 : 0.1),
      (t, k) => (k === 65 && Math.abs(t - 391) < 18 ? 0.7 : 0.1),
    )
    expect(trial(source, line)).toEqual(line.map(([a, , k]) => [a, k]))
  }
})

it('唱稳在中间键上的短装饰音即使只有 40 毫秒也保留，逐键起音不能被前置清理吞掉', () => {
  for (const ms of [40, 45, 70]) {
    const line: Phrasing = [
      [160, 360, 60, 72],
      [360, 360 + ms, 62, 62],
      [360 + ms, 820, 64, 71],
    ]
    const key = (t: number) => (t < 360 ? 60 : t < 360 + ms ? 62 : 64)
    const source = signal(key, [160])
    const energy = Float32Array.from({ length: 600 }, (_, i) => (i % 3 === 1 ? 0.01 : 1))
    source.direct = { energy, swift: source.swift }
    source.polyphony = evidence(
      (t, k) => (key(t) === k ? 0.96 : 0.05),
      (t, k) => (k === 62 && Math.abs(t - 360) < 20 ? 0.97 : 0.02),
    )
    expect(trial(source, line)).toEqual(line.map(([a, , k]) => [a, k]))
  }
})

it('高八度人声和下方声部同时存在，无法靠共用倍频断言哪个是帮唱', () => {
  const line: Phrasing = [
    [200, 380, 58, 77],
    [380, 560, 70, 67],
    [560, 800, 72, 80],
  ]
  const source = signal((t) => (t < 380 ? 58 : t < 560 ? 70 : 72), [200, 560])
  source.polyphony = evidence((_t, k) => (k === 58 ? 0.7 : k === 70 ? 0.64 : 0.05))
  expect(trial(source, line)).toEqual(line.map(([a, , k]) => [a, k]))
})
