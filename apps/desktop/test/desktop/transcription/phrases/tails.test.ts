import { expect, it } from 'vitest'
import { traceVoice } from '../../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { signal, evidence } from './measurement'

const score: Phrasing = [
  [150, 445, 62, 68],
  [445, 660, 65, 66],
]
function reflected(
  rise: number,
  mode: 'sung' | 'missing' | 'late' = 'sung',
  delay = 897,
  gainEcho = 0.11,
) {
  const key = (t: number) => (t < 445 ? 62 : 65)
  const gain = (t: number) => Math.min(1, Math.max(0, (rise - 32 - t) / 10, (t - rise) / 9))
  const voice = signal(key, [150, 445], gain)
  const dry = voice.pcm.slice()
  for (let j = delay; j < dry.length; ++j)
    voice.pcm[j] = Math.round(dry[j]! + gainEcho * dry[j - delay]!)
  voice.polyphony = evidence(
    (t, k) => (k === key(t) ? 0.82 : 0.08),
    (t, k) =>
      mode !== 'missing' && k === 62 && Math.abs(t - rise - (mode === 'late' ? 75 : 0)) < 13
        ? 0.9
        : 0.05,
  )
  voice.direct = { energy: new Float32Array(600).fill(1), swift: voice.swift.slice() }
  return voice
}

it('回声填住停唱的底部时，查原声的下降和恢复，短字不必等到最响才落键', () => {
  for (const rise of [320, 337, 359, 365]) {
    const notes = traceVoice(reflected(rise), score).notes
    expect(
      notes.map((n) => n[2]),
      String(rise),
    ).toEqual([62, 62, 65])
    expect(Math.abs(notes[0]![1] - rise + 32)).toBeLessThanOrEqual(6)
    expect(Math.abs(notes[1]![0] - rise)).toBeLessThanOrEqual(5)
    expect(notes[1]![1]).toBe(445)
  }
})

it('残响下没有独立字头、起声属于下一键或剩余时间太短时，保留原边界', () => {
  const wrong = reflected(340)
  wrong.direct!.swift = signal((t) => (t < 332 ? 62 : 65), []).swift
  for (const input of [reflected(340, 'missing'), reflected(340, 'late'), reflected(396), wrong])
    expect(traceVoice(input, score).notes).toEqual(score)
})

function surge(key = 64) {
  const envelope = (t: number) => 1 - 0.92 * Math.exp(-0.5 * ((t - 326) / 34) ** 2)
  const input = signal(() => key, [150, 360], envelope)
  input.polyphony = evidence(
    (_, k) => (k === key ? 0.74 : 0.08),
    (t, k) => (k === key && Math.abs(t - 360) < 15 ? 0.9 : 0.06),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  return input
}

it('持续元音慢慢变轻再变响，音量低谷和强起声峰不能拼出第二个字', () => {
  for (const k of [52, 64, 71]) {
    const one: Phrasing = [[150, 590, k, 70]]
    const input = surge(k)
    expect(traceVoice(input, one).notes).toEqual(one)
    const written: Phrasing = [
      [150, 360, k, 70],
      [360, 590, k, 63],
    ]
    expect(traceVoice(input, written).notes).toEqual(written)
  }
})

it('音量起伏结束之后另有真字头，不能借前一个低谷抹去换字', () => {
  const input = surge()
  input.syllables = signal(() => 64, [150, 420]).syllables
  input.articulation![21] = 2
  input.polyphony = evidence(
    (_, k) => (k === 64 ? 0.81 : 0.05),
    (t, k) => (k === 64 && Math.abs(t - 420) < 14 ? 0.91 : 0.08),
  )
  expect(traceVoice(input, [[150, 620, 64, 70]]).notes).toHaveLength(2)
})

function quietWord() {
  const input = signal(
    () => 64,
    [150, 380],
    (t) => (t >= 350 && t < 371 ? 0.63 : 1),
  )
  input.syllables[3 * 19] = 0.54
  input.syllables[3 * 18 + 1] = 0.55
  input.changes = new Uint8Array(51)
  input.changes[19] = 1
  input.articulation![19] = 2
  input.polyphony = evidence(
    (_, k) => (k === 64 ? 0.72 : 0.03),
    (t, k) => (k === 64 && Math.abs(t - 386) < 12 ? 0.73 : 0.07),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  return input
}

it('连续换字时音素和频谱都更新，单侧 WORLD 短暂掉帧还可以用中央人声和原波形复核', () => {
  const line: Phrasing = [[150, 492, 64, 70]]
  for (const missing of [false, true]) {
    const input = quietWord()
    if (missing) input.world.fill(0, 56, 68)
    const notes = traceVoice(input, line).notes
    expect(notes.map((n) => n[2])).toEqual([64, 64])
    expect(Math.abs(notes[1]![0] - 380)).toBeLessThanOrEqual(14)
    expect(notes[0]![1]).toBe(notes[1]![0])
  }
})
it('缺帧一侧的周期或中央声部矛盾、两边都缺、没有换字时都不能补键', () => {
  const line: Phrasing = [[150, 492, 64, 70]]
  const other = quietWord()
  other.pcm = signal((t) => (t < 350 ? 60 : 64), []).pcm
  const side = quietWord()
  side.direct!.swift = signal((t) => (t < 350 ? 60 : 64), []).swift
  const both = quietWord()
  both.world.fill(0, 76, 90)
  const uncertain = quietWord()
  uncertain.changes!.fill(0)
  uncertain.articulation!.fill(1)
  const off = quietWord()
  off.world.fill(6700, 50, 56)
  for (const input of [other, side, both, uncertain, off]) {
    input.world.fill(0, 56, 68)
    expect(traceVoice(input, line).notes).toEqual(line)
  }
})

it('前一个低谷刚结束就换辅音，必须把周期核对到新字头，而不能沿用低谷内的周期', () => {
  const input = surge()
  input.syllables = signal(() => 64, [150, 380]).syllables
  input.articulation![19] = 2
  input.changes = new Uint8Array(51)
  input.changes[19] = 1
  input.polyphony = evidence(
    (_, k) => (k === 64 ? 0.74 : 0.08),
    (t, k) => (k === 64 && Math.abs(t - 380) < 15 ? 0.9 : 0.06),
  )
  for (let j = Math.round(367 * 22.05); j < Math.round(380 * 22.05); j++)
    input.pcm[j] = Math.round(6300 * Math.sin(j * j * 0.01))
  const notes = traceVoice(input, [[150, 620, 64, 70]]).notes
  expect(notes.map((n) => n[2])).toEqual([64, 64])
  expect(Math.abs(notes[1]![0] - 380)).toBeLessThanOrEqual(15)
})

it('元音突然变弱再变强，周期一直连贯且没有换字，逐键峰不能独自制造新音', () => {
  for (const key of [49, 55, 60, 64, 68, 73, 79])
    for (const bottom of [0.1, 0.13, 0.16, 0.2, 0.23]) {
      const input = signal(
        () => key,
        [150],
        (t) =>
          bottom +
          (1 - bottom) *
            0.5 *
            (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, (Math.abs(t - 325) - 14) / 12)))),
      )
      input.polyphony = evidence(
        (_, k) => (k === key ? 0.74 : 0.08),
        (t, k) => (k === key && Math.abs(t - 340) < 15 ? 0.9 : 0.06),
      )
      input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
      input.articulation!.fill(1)
      const one: Phrasing = [[150, 590, key, 70]]
      expect(traceVoice(input, one).notes, [key, bottom].join('/')).toEqual(one)
    }
})
it('低谷后一侧缺帧，原声的最短稳定周期指向高八度时不能按同键补音', () => {
  const input = quietWord()
  input.world.fill(0, 76, 87)
  input.pcm = signal(
    (t) => (t >= 380 ? 76 : 64),
    [],
    (t) => (t >= 350 && t < 371 ? 0.63 : 1),
  ).pcm
  const one: Phrasing = [[150, 492, 64, 70]]
  expect(traceVoice(input, one).notes).toEqual(one)
})

it('回声强到能测出同一音高，波形在停唱两边仍有断点时保留短字', () => {
  const input = reflected(336, 'sung', 861, 0.16)
  const notes = traceVoice(input, score).notes
  expect(notes.map((n) => n[2])).toEqual([62, 62, 65])
  expect(Math.abs(notes[1]![0] - 336)).toBeLessThanOrEqual(6)
})

it('颤音遇到强弱变化时，即使逐键和音节模型都给了峰，也要查连续波形', () => {
  for (const key of [50, 59, 69, 77]) {
    const input = signal(
      (t) => key + 0.27 * Math.sin(t * 0.031),
      [150, 340],
      (t) =>
        0.21 +
        0.395 * (1 - Math.cos(Math.PI * Math.max(0, Math.min(1, (Math.abs(t - 324) - 16) / 14)))),
    )
    input.polyphony = evidence(
      (_, k) => (k === key ? 0.74 : 0.08),
      (t, k) => (k === key && Math.abs(t - 340) < 15 ? 0.9 : 0.06),
    )
    input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
    input.syllables[3 * 17] = 0.57
    input.syllables[3 * 16 + 1] = 0.52
    input.articulation![17] = 2
    input.changes = new Uint8Array(51)
    const one: Phrasing = [[150, 540, key, 70]]
    expect(traceVoice(input, one).notes, String(key)).toEqual(one)
  }
})

it('唱轻时确实停唱，整段元音周期相似也须保留再次起音', () => {
  for (const k of [52, 60, 64, 67, 71])
    for (const [a, b] of [
      [336, 356],
      [352, 360],
    ] as const) {
      const input = surge(k)
      input.articulation![18] = 2
      input.changes = new Uint8Array(51)
      input.changes[18] = 1
      input.pcm.fill(0, Math.round(a * 22.05), Math.round(b * 22.05))
      const notes = traceVoice(input, [[150, 620, k, 70]]).notes
      expect(
        notes.map((n) => n[2]),
        [k, a].join('/'),
      ).toEqual([k, k])
      expect(Math.abs(notes[1]![0] - 360)).toBeLessThanOrEqual(15)
    }
})
