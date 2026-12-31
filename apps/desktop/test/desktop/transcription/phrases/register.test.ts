import { expect, it } from 'vitest'
import { traceVoice } from '../../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { signal, evidence } from './measurement'

function harmony(target: number, shift: number, repeat = false) {
  const wrong = target - shift
  const before = repeat ? target : target + 2
  const after = repeat ? target : target + 1
  const stop = repeat ? 610 : 420
  const score: Phrasing = [
    [125, 235, before, 64],
    [235, 420, wrong, 72],
    ...(repeat ? [[420, stop, wrong, 60] as Phrasing[number]] : []),
    [stop, stop + 180, after, 66],
  ]
  const key = (t: number) => (t < 235 ? before : t < stop ? target : after)
  const mix = (t: number) => (t >= 235 && t < stop ? wrong : key(t))
  const peaks = repeat ? [125, 420, stop] : [125, 235, stop]
  const input = signal(key, peaks)
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift }
  input.swift = signal(mix, peaks).swift
  input.polyphony = evidence(
    (t, k) => (k === key(t) ? 0.72 : k === mix(t) ? 0.4 : 0.03),
    (t, k) => (peaks.some((p) => Math.abs(t - p) < 15 && k === key(p)) ? 0.87 : 0.06),
  )
  return { score, input, wrong }
}

it('快句里强和声把神经基频带偏一个八度，原声周期、中央人声和前后句仍在主唱音区', () => {
  for (const [key, delta] of [
    [68, 12],
    [55, -12],
  ] as const) {
    const { score, input } = harmony(key, delta)
    const copy = structuredClone(score)
    const expected = structuredClone(score)
    expected[1]![2] = key
    expect(traceVoice(input, score).notes).toEqual(expected)
    expect(score).toEqual(copy)
  }
})

it('同一元音连续两个片段误降八度，纠正后只接回没有独立起声的片段', () => {
  const { score, input } = harmony(72, 12, true)
  const notes = traceVoice(input, score).notes
  expect(notes.map(([a, b, k]) => [a, b, k])).toEqual([
    [125, 420, 72],
    [420, 610, 72],
    [610, 790, 72],
  ])
  const separate = harmony(72, 12, true)
  separate.input.syllables![3 * 12] = 0.8
  separate.input.articulation![12] = 2
  expect(traceVoice(separate.input, separate.score).notes.map((x) => x[0])).toEqual([
    125, 235, 420, 610,
  ])
})

it('真实八度跳进、只有强泛音、中央声部不同意或隔着气口时，不按邻键搬动音区', () => {
  const make = () => harmony(66, 12)
  const real = make()
  const original = signal((t) => (t < 235 ? 68 : t < 420 ? 54 : 67), [125, 235, 420])
  real.input.world = original.world
  real.input.pcm = original.pcm
  real.input.direct!.swift = original.swift
  const overtone = make()
  overtone.input.pcm = original.pcm
  const side = make()
  side.input.direct!.swift = original.swift
  const rest = make()
  rest.score[0]![1] = 177
  const unconfirmed = make()
  unconfirmed.input.polyphony = undefined
  for (const { input, score } of [real, overtone, side, rest, unconfirmed])
    expect(traceVoice(input, score).notes.map((n) => n[2])).toEqual([68, 54, 67])
})

function duet() {
  const actual = signal(() => 61, [175])
  actual.direct = { energy: new Float32Array(600).fill(1), swift: actual.swift }
  actual.swift = signal((t) => (t < 320 ? 65 : 61), [175]).swift
  actual.articulation![16] = 1
  actual.polyphony = evidence(
    (t, k) => (k === 61 ? 0.66 : k === 65 && t < 340 ? 0.72 : 0.05),
    (t, k) => (k === 61 && Math.abs(t - 175) < 17 ? 0.82 : 0.04),
  )
  return actual
}

it('字头就同时存在主唱与和声，中央主唱从头到尾未换键时去掉前面错跟的声部', () => {
  const notes: Phrasing = [
    [175, 320, 65, 70],
    [320, 500, 61, 67],
  ]
  const out = traceVoice(duet(), notes).notes
  expect(out.map(([a, b, k]) => [a, b, k])).toEqual([[175, 500, 61]])
})

it('真正换音、先后起声、分离后只有一条音高轨迹支持或中间有停顿时仍保留两音', () => {
  const notes: Phrasing = [
    [175, 320, 65, 70],
    [320, 500, 61, 67],
  ]
  const main = duet()
  main.direct!.swift = main.swift
  const low = duet()
  low.world = signal((t) => (t < 320 ? 65 : 61), []).world
  const crossed = duet()
  crossed.polyphony = evidence(
    (t, k) => (k === (t < 320 ? 65 : 61) ? 0.8 : 0.1),
    (t, k) => (k === 61 && Math.abs(t - 320) < 16 ? 0.84 : 0.1),
  )
  const word = duet()
  word.articulation![16] = 2
  word.syllables[48] = 0.75
  const closed = duet()
  closed.pcm = signal(
    () => 61,
    [175],
    (t) => (t >= 307 && t < 320 ? 0 : 1),
  ).pcm
  const missing = duet()
  missing.direct = undefined
  for (const [name, input] of Object.entries({ main, low, crossed, word, closed, missing }))
    expect(
      traceVoice(input, notes).notes.map((n) => n[2]),
      name,
    ).toEqual([65, 61])
})

it('第二谐波压过基频时，混合声与原键独立强击仍能保住真实低音', () => {
  const { input, score } = harmony(66, 12)
  const freq = 440 * 2 ** ((54 - 69) / 12)
  for (let i = Math.round(235 * 22.05); i < Math.round(420 * 22.05); i++) {
    const phase = (2 * Math.PI * freq * i) / 22050
    input.pcm[i] = Math.round(7800 * (0.26 * Math.sin(phase) + Math.sin(phase * 2)))
  }
  for (const harmonic of [false, true]) {
    input.polyphony = evidence(
      (t, k) => (t >= 235 && t < 420 ? (k === 66 ? 0.72 : k === 54 ? 0.4 : 0.03) : 0.03),
      (t, k) => ((k === 54 || (harmonic && k === 66)) && Math.abs(t - 235) < 15 ? 0.9 : 0.06),
    )
    expect(traceVoice(input, score).notes).toEqual(score)
  }
})

it('分离后中央声道损失过大时，不用残留声部删除完整的短音', () => {
  const notes: Phrasing = [
    [175, 320, 65, 70],
    [320, 500, 61, 67],
  ]
  for (const left of [true, false]) {
    const input = duet()
    input.pcm = signal((t) => (t < 320 ? 65 : 61), [175]).pcm
    const energy = input.direct!.energy
    for (let j = 0; j < energy.length / 3; ++j) if (j * 5 < 320 === left) energy[3 * j + 2] = 0.01
    expect(traceVoice(input, notes).notes).toEqual(notes)
  }
})

it('合并八度误判的碎片前后复查同键再起，不能吃掉夹在音内的真停唱', () => {
  const line: Phrasing = [
    [125, 235, 72, 64],
    [235, 420, 60, 72],
    [420, 600, 73, 66],
  ]
  for (const [release, attack] of [
    [305, 340],
    [325, 340],
    [327, 342],
    [327, 339],
    [329, 341],
    [333, 345],
  ] as const) {
    const pause = (t: number) => t >= release && t < attack
    const key = (t: number) => (t < 420 ? 72 : 73)
    const mix = (t: number) => (t < 235 ? 72 : t < 420 ? 60 : 73)
    const attacks = [125, attack, 420]
    const input = signal(
      (t) => (pause(t) ? 0 : key(t)),
      attacks,
      (t) => (pause(t) ? 0 : 1),
    )
    input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift }
    input.swift = signal((t) => (pause(t) ? 0 : mix(t)), attacks).swift
    input.polyphony = evidence(
      (t, k) => (pause(t) ? 0.03 : k === key(t) ? 0.72 : k === mix(t) ? 0.4 : 0.03),
      (t, k) => (attacks.some((p) => k === key(p) && Math.abs(t - p) < 14) ? 0.9 : 0.06),
    )
    input.articulation!.fill(1)
    input.articulation![17] = 2
    const notes = traceVoice(input, line).notes
    expect(notes.map((n) => n[2])).toEqual([72, 72, 73])
    expect(Math.abs(notes[0]![1] - release)).toBeLessThanOrEqual(3)
    expect(Math.abs(notes[1]![0] - attack)).toBeLessThanOrEqual(3)
  }
})

it('把叠唱拉回主唱后，以真正的停唱和字头替代误跟和声的交界', () => {
  const pause = (t: number) => t >= 375 && t < 410
  const input = signal(
    (t) => (pause(t) ? 0 : 61),
    [175, 410],
    (t) => (pause(t) ? 0 : 1),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift }
  input.swift = signal((t) => (t < 320 ? 65 : pause(t) ? 0 : 61), []).swift
  input.articulation!.fill(1)
  input.articulation![21] = 2
  input.polyphony = evidence(
    (t, k) => (k === 61 && !pause(t) ? 0.66 : k === 65 && t < 340 ? 0.72 : 0.05),
    (t, k) => (k === 61 && (Math.abs(t - 175) < 17 || Math.abs(t - 410) < 14) ? 0.82 : 0.04),
  )
  const notes = traceVoice(input, [
    [175, 320, 65, 70],
    [320, 520, 61, 67],
  ]).notes
  expect(notes.map((n) => n[2])).toEqual([61, 61])
  expect(Math.abs(notes[0]![1] - 375)).toBeLessThanOrEqual(3)
  expect(Math.abs(notes[1]![0] - 410)).toBeLessThanOrEqual(3)
})
