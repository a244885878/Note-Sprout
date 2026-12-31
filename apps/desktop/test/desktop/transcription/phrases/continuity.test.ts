import { expect, it } from 'vitest'
import { traceVoice } from '../../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { evidence, signal } from './measurement'

const score: Phrasing = [
  [170, 350, 64, 68],
  [350, 553, 64, 74],
]

function sung(level?: (time: number) => number) {
  const data = signal((t) => 64 + 0.11 * Math.sin(t / 47), [170], level)
  data.polyphony = evidence(
    (_, k) => (k === 64 ? 0.68 : 0.07),
    (_, k) => (k === 64 ? 0.44 : 0.08),
  )
  data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
  data.syllables[3 * 18] = 0.12
  data.syllables[3 * 18 + 1] = 0.35
  return data
}

it('两个同键之间波形与元音都延续，收尾处只有收声而无再起时不重复落键', () => {
  const tail = sung((t) => (t < 300 ? 1 : Math.max(0.4, 1 - (t - 300) / 150)))
  tail.syllables[3 * 18] = 0.03
  tail.syllables[3 * 17 + 1] = 0.7
  for (let j = 18; j <= 25; j++) tail.syllables[3 * j + 2] = 0.25
  for (const input of [sung(), tail]) {
    expect(traceVoice(input, score).notes).toEqual([[170, 553, 64, 68]])
  }
})

it('基频窗看似连续时仍要保留真实的闭合、擦音、换字、逐键重击和声部冲突', () => {
  const closure = sung((t) => (t >= 330 && t < 336 ? 0 : 1))
  const noise = sung()
  for (let j = 0; j < noise.pcm.length; j++) {
    if (j / 22.05 >= 343 && j / 22.05 < 361)
      noise.pcm[j] = Math.round(8100 * Math.sin(j * j * 0.01))
  }
  const word = sung()
  word.articulation![18] = 2
  const strike = sung()
  strike.polyphony = evidence(
    (_, k) => (k === 64 ? 0.67 : 0.04),
    (t, k) => (k === 64 && Math.abs(t - 350) < 17 ? 0.88 : 0.08),
  )
  const conflict = sung()
  conflict.direct!.swift = signal(() => 70, []).swift
  const onset = sung()
  onset.syllables[3 * 18] = 0.51
  const other = sung()
  other.polyphony = evidence((_, k) => (k === 60 ? 0.75 : 0.16))
  for (const input of [closure, noise, word, strike, conflict, onset, other])
    expect(traceVoice(input, score).notes).toEqual(score)
})

function joined(gap: number, strong = true) {
  const input = signal(
    () => 62,
    [180],
    (t) => (t >= 340 - gap && t < 340 ? 0 : 1),
  )
  input.polyphony = evidence(
    (t, k) => (k === 62 && (t < 340 - gap || t >= 340) ? 0.72 : 0.08),
    (t, k) => (strong && k === 62 && Math.abs(t - 340) < 16 ? 0.92 : 0.07),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  return input
}

it('快句中同键短暂停声后起音鲜明，两侧基频唱稳时补回后一击', () => {
  const line: Phrasing = [[180, 430, 62, 74]]
  for (const gap of [28, 35]) {
    const { notes } = traceVoice(joined(gap), line)
    expect(notes.map((p) => p[2])).toEqual([62, 62])
    expect(Math.abs(notes[1]![0] - 340)).toBeLessThanOrEqual(10)
    expect(notes[0]![1]).toBeLessThanOrEqual(notes[1]![0])
    expect(notes[1]![1]).toBe(430)
  }
  const against = joined(30)
  against.direct!.swift = signal((t) => (t < 340 ? 62 : 64), []).swift
  for (const data of [joined(0), joined(8), joined(26, false), against])
    expect(traceVoice(data, line).notes).toEqual(line)
})

it('同键连唱确有字头和逐键再起时，不让紧邻的下一键挡住快速换字', () => {
  const line: Phrasing = [
    [150, 448, 62, 70],
    [448, 610, 65, 67],
  ]
  const example = () => {
    const input = signal(
      (t) => (t < 448 ? 62 : 65),
      [150, 340],
      (t) => (t >= 292 && t < 332 ? 0.36 : 1),
    )
    input.syllables[3 * 17] = 0.61
    input.polyphony = evidence(
      (t, k) => (k === (t < 448 ? 62 : 65) ? 0.66 : 0.07),
      (t, k) => (k === 62 && Math.abs(t - 340) < 17 ? 0.61 : 0.09),
    )
    input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
    return input
  }
  const hit = traceVoice(example(), line)
  expect(hit.notes.map((p) => p[2])).toEqual([62, 62, 65])
  expect(Math.abs(hit.notes[1]![0] - 335)).toBeLessThanOrEqual(15)
  const missing = example()
  missing.syllables[3 * 17] = 0
  const flat = example()
  flat.pcm = signal((t) => (t < 448 ? 62 : 65), []).pcm
  const side = example()
  side.polyphony = evidence(
    (_, k) => (k === 62 ? 0.66 : 0.08),
    (t, k) => (k === 65 && Math.abs(t - 340) < 15 ? 0.9 : 0.07),
  )
  for (const data of [missing, flat, side]) expect(traceVoice(data, line).notes).toEqual(line)
})

it('周期连续但没有换字或收尾证据时保留初稿，不能凭平稳就吞掉同键', () => {
  const input = sung()
  input.syllables[3 * 18] = 0.01
  input.syllables[3 * 18 + 1] = 0.01
  expect(traceVoice(input, score).notes).toEqual(score)
})

it('连续滑入下一键时，一个宽的起声峰不能同时补出前一键的重复起音', () => {
  const line: Phrasing = [
    [150, 448, 62, 70],
    [448, 610, 65, 67],
  ]
  const pitch = (t: number) => (t < 438 ? 62 : t < 458 ? 62 + (t - 438) * 0.15 : 65)
  const input = signal(pitch, [150, 340], (t) => (t >= 292 && t < 332 ? 0.36 : 1))
  input.syllables[3 * 17] = 0.61
  input.syllables[3 * 18] = 0.54
  input.syllables[3 * 19] = 0.48
  input.syllables[3 * 20] = 0.41
  input.polyphony = evidence(
    (t, k) => (k === (t < 448 ? 62 : 65) ? 0.62 : 0.07),
    (t, k) =>
      k === 62 && Math.abs(t - 340) < 17 ? 0.59 : k === 65 && Math.abs(t - 448) < 15 ? 0.94 : 0.07,
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  expect(traceVoice(input, line).notes).toEqual(line)
})

it('收尾滑落后只剩气声时不把它单独弹响，真实短音、独立起声或持续的第二声部仍保留', () => {
  const events: Phrasing = [
    [120, 320, 60, 70],
    [320, 532, 57, 64],
    [545, 685, 62, 69],
  ]
  function take(len = 25) {
    const pitch = (t: number) => (t < 320 ? 60 : t < 320 + len ? 57 : t < 545 ? 0 : 62)
    const data = signal(pitch, [120, 545], (t) => (t >= 320 + len && t < 545 ? 0.04 : 1))
    data.polyphony = evidence((t, k) => (k === 57 ? 0.14 : k === pitch(t) ? 0.72 : 0.05))
    data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
    data.syllables[3 * 18 + 1] = 0.79
    for (let i = 19; i <= 26; i++) data.syllables[3 * i + 2] = 0.05
    return data
  }
  const input = take()
  const v = traceVoice(input, events)
  expect(v.notes.map(([a, , k]) => [a, k])).toEqual([
    [120, 60],
    [545, 62],
  ])
  expect(v.notes[0]![1]).toBeLessThanOrEqual(370)
  const repeat = take()
  repeat.syllables[3 * 16] = 0.75
  const harmony = take()
  harmony.polyphony = evidence((_, k) => (k === 57 ? 0.62 : 0.24))
  const mic = take()
  mic.direct!.swift = signal((t) => (t < 320 ? 60 : 57), []).swift
  for (const data of [take(60), repeat, harmony, mic])
    expect(traceVoice(data, events).notes.map((n) => n[2])).toEqual([60, 57, 62])
})

it('短促换字与半音滑入共用同一起声时，不在换键前再多弹一次', () => {
  const line: Phrasing = [
    [140, 455, 62, 69],
    [455, 740, 63, 72],
  ]
  const input = signal(
    (t) => 62 + Math.max(0, Math.min(1, (t - 425) / 60)),
    [140, 350],
    (t) => (t >= 298 && t < 341 ? 0.32 : 1),
  )
  input.syllables[3 * 18] = 0.74
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  input.polyphony = evidence(
    (t, k) => (k === (t < 455 ? 62 : 63) ? 0.76 : 0.09),
    (t, k) =>
      (k === 62 && Math.abs(t - 350) < 16) || (k === 63 && Math.abs(t - 455) < 16) ? 0.92 : 0.1,
  )
  expect(traceVoice(input, line).notes.map((n) => n[2])).toEqual([62, 63])
})

it('同一元音的平滑音量起伏遇到弱起声峰，不应误落第二键', () => {
  const input = signal(
    () => 62,
    [150, 340],
    (t) => 1 - 0.68 * Math.exp(-(((t - 310) / 14) ** 2)),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  input.articulation!.fill(1)
  input.syllables[3 * 17] = input.syllables[3 * 16 + 1] = 0.49
  input.polyphony = evidence(
    (_, k) => (k === 62 ? 0.7 : 0.07),
    (t, k) => (k === 62 && Math.abs(t - 340) < 17 ? 0.5 : 0.09),
  )
  const track: Phrasing = [[150, 430, 62, 64]]
  expect(traceVoice(input, track).notes).toEqual(track)
  const closed = joined(30)
  closed.articulation!.fill(1)
  expect(traceVoice(closed, [[180, 430, 62, 74]]).notes).toHaveLength(2)
})

it('持续强元音跨过短暂基频空白时可以接回，有相反音高或发音证据时保留原谱', () => {
  const line: Phrasing = [
    [150, 340, 72, 68],
    [340, 555, 72, 62],
  ]
  function take() {
    const input = signal(() => 72, [150])
    input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
    input.articulation!.fill(1)
    input.changes = new Uint8Array(51)
    input.polyphony = evidence((_, k) => (k === 72 ? 0.84 : 0.07))
    for (let i = 0; i < input.swift.length / 2; i++)
      if (Math.abs(i * 16 - 340) < 66) input.swift[i * 2 + 1] = 0.23
    return input
  }
  const input = take()
  const delayed = take()
  delayed.articulation!.fill(0, 0, 18)
  delayed.swift = delayed.direct!.swift.slice()
  for (const held of [input, delayed])
    expect(traceVoice(held, line).notes).toEqual([[150, 555, 72, 68]])
  const unknown = take()
  unknown.articulation!.fill(0)
  const changed = take()
  changed.changes![17] = 1
  const other = take()
  other.swift = signal((t) => (t >= 320 && t <= 365 ? 70 : 72), []).swift
  other.world = signal((t) => (t >= 320 && t <= 365 ? 70 : 72), []).world
  const noProof = take()
  noProof.swift.fill(0, 40)
  const tooSoft = take()
  tooSoft.polyphony = evidence((_, k) => (k === 72 ? 0.42 : 0.07))
  const breath = take()
  breath.pcm = signal(
    () => 72,
    [],
    (t) => (t >= 327 && t < 346 ? 0.02 : 1),
  ).pcm
  for (const actual of [unknown, changed, other, noProof, tooSoft, breath])
    expect(traceVoice(actual, line).notes).toEqual(line)
})

it('基频中段短暂掉线时，仅在整段都能排除另一键的情况下撤销错写的落键', () => {
  const line: Phrasing = [
    [150, 340, 72, 68],
    [340, 555, 68, 62],
  ]
  function take() {
    const input = signal(() => 72, [150])
    input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
    input.articulation!.fill(1)
    input.polyphony = evidence((_, k) => (k === 72 ? 0.84 : 0.07))
    for (let i = 0; i < input.swift.length / 2; i++)
      if (Math.abs(i * 16 - 340) < 75) input.swift[i * 2 + 1] = 0.23
    return input
  }
  const result = traceVoice(take(), line)
  expect(result.notes).toEqual([[150, 555, 72, 68]])
  const other = take()
  other.polyphony = evidence((t, k) => (k === 72 ? 0.84 : k === 68 && t > 420 ? 0.72 : 0.07))
  const finish = take()
  finish.direct!.swift = signal((t) => (t > 437 ? 68 : 72), []).swift
  for (const data of [other, finish]) expect(traceVoice(data, line).notes).toHaveLength(2)
})

it('后一键起声偏晚且短时基频丢失时，不能用整段平均值抹去末尾的真实换字', () => {
  const pitch = (t: number) => (t < 505 ? 72 : 68)
  const data = signal(pitch, [150, 505])
  data.articulation!.fill(1, 0, 22)
  data.articulation![25] = 2
  for (let i = 0; i < data.swift.length / 2; i++)
    if (Math.abs(i * 16 - 340) < 45 || i * 16 >= 497) data.swift[i * 2 + 1] = 0.23
  data.direct = {
    energy: new Float32Array(600).fill(1),
    swift: signal((t) => (t < 540 ? 72 : 68), []).swift,
  }
  data.polyphony = evidence(
    (t, k) => (k === 72 ? (t < 505 ? 0.95 : 0.1) : k === 68 ? (t < 505 ? 0.01 : 0.54) : 0),
    (t, k) => (k === 68 && Math.abs(t - 505) <= 13 ? 0.91 : 0.06),
  )
  const notes = traceVoice(data, [
    [150, 340, 72, 68],
    [340, 580, 68, 62],
  ]).notes
  expect(notes.map((n) => n[2])).toEqual([72, 68])
})

it('同键第二字落在短暂停声之后，即使边界前后是持续元音也要保留两击', () => {
  for (const time of [245, 505])
    for (const width of [25, 45]) {
      const quiet = (t: number) => t >= time - 15 && t < time
      const data = signal(
        (t) => (quiet(t) ? 0 : 72),
        [150, time],
        (t) => (quiet(t) ? 0 : 1),
      )
      data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
      data.articulation!.fill(1)
      data.articulation![Math.round(time / 20)] = 2
      for (let i = 0; i < data.swift.length / 2; i++)
        if (Math.abs(i * 16 - 340) < width) data.swift[i * 2 + 1] = 0.23
      data.polyphony = evidence(
        (t, k) => (k === 72 && !quiet(t) ? 0.84 : 0.05),
        (t, k) => (k === 72 && Math.abs(t - time) <= 13 ? 0.91 : 0.06),
      )
      expect(
        traceVoice(data, [
          [150, 340, 72, 68],
          [340, 580, 72, 62],
        ]).notes.map((n) => n[2]),
      ).toEqual([72, 72])
    }
})
