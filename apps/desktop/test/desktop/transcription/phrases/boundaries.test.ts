import { expect, it } from 'vitest'
import { measure } from '../../../../electron/renderer/transcription/analysis/frames'
import { softRestarts } from '../../../../electron/renderer/transcription/phrase/rapid/reattacks'
import { traceVoice } from '../../../../electron/renderer/transcription/trace'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { signal, evidence } from './measurement'

function closedNote(end: number, gap = 36) {
  const rise = 335
  const step = (t: number) => (t < end ? 62 : 65)
  const input = signal(step, [165, end], (t) => {
    if (t < rise - gap) return Math.min(1, (rise - gap - t) / 12)
    return Math.max(0, Math.min(1, (t - rise) / 12))
  })
  input.polyphony = evidence(
    (t, k) => (k === step(t) && (t < rise - gap || t >= rise) ? 0.82 : 0.05),
    (t, k) => (k === 62 && Math.abs(t - rise) < 16 ? 0.86 : 0.06),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  return input
}

it('换字后的短元音从离开闭合处算起，不能等到最响时才落键', () => {
  for (const end of [414, 416, 440]) {
    const line: Phrasing = [
      [165, end, 62, 66],
      [end, 600, 65, 64],
    ]
    const { notes } = traceVoice(closedNote(end), line)
    expect(notes.map((p) => p[2])).toEqual([62, 62, 65])
    expect(Math.abs(notes[1]![0] - 335)).toBeLessThanOrEqual(4)
    expect(notes[1]![1] - notes[1]![0]).toBeGreaterThanOrEqual(75)
    expect(notes[1]![1]).toBe(end)
    expect(notes[0]![1]).toBeLessThanOrEqual(303)
  }
})

it('真实闭合以后只剩一小截、低谷太短或没有独立再击时不强凑第二个字', () => {
  for (const end of [395, 414]) {
    const line: Phrasing = [
      [165, end, 62, 66],
      [end, 600, 65, 64],
    ]
    const noStrike = closedNote(end)
    noStrike.polyphony!.fill(0, noStrike.polyphony!.length / 2)
    for (const input of [noStrike, closedNote(end, 8), ...(end === 395 ? [closedNote(end)] : [])])
      expect(traceVoice(input, line).notes).toEqual(line)
  }
})

function vowel(peak: number) {
  const data = signal((t) => 70 + 0.12 * Math.sin((t - 355) / 75), [165])
  data.polyphony = evidence(
    (_, k) => (k === 70 ? 0.88 : 0.04),
    (t, k) => (k === 70 && Math.abs(t - 355) < 15 ? peak : 0.11),
  )
  data.articulation!.fill(1)
  data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
  return data
}

it('音高、逐键强度和波形都持续时，单独一个弱逐键峰不应再击', () => {
  const line: Phrasing = [
    [165, 355, 70, 66],
    [355, 547, 70, 68],
  ]
  expect(traceVoice(vowel(0.5), line).notes).toEqual([[165, 547, 70, 66]])
  const mistaken: Phrasing = [line[0]!, [355, 547, 73, 68]]
  expect(traceVoice(vowel(0.5), mistaken).notes).toEqual([[165, 547, 70, 66]])
  const change = vowel(0.5)
  change.articulation![18] = 2
  const pulse = vowel(0.5)
  pulse.syllables[3 * 18] = 0.24
  const fluctuating = vowel(0.5)
  fluctuating.polyphony = evidence(
    (t, k) => (k !== 70 ? 0.02 : t > 320 && t < 350 ? 0.22 : 0.95),
    (t, k) => (k === 70 && Math.abs(t - 355) < 15 ? 0.5 : 0.11),
  )
  for (const [name, data] of Object.entries({ strike: vowel(0.91), change, pulse, fluctuating }))
    expect(traceVoice(data, line).notes, name).toEqual(line)
})

function briefStep(start: number, end: number, peak: boolean) {
  const ramp = (t: number, at: number) => Math.min(1, Math.max(0, 0.5 + (t - at) / 32))
  const pitch = (t: number) => 59 + 4 * ramp(t, start) - 6 * ramp(t, end)
  const input = signal(pitch, [165, end])
  input.polyphony = evidence(
    (t, k) => (k === (t < start ? 59 : t < end ? 63 : 57) ? 0.76 : 0.06),
    (t, k) => (peak && k === 63 && Math.abs(t - start) < 15 ? 0.8 : 0.07),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  return input
}

it('前后两个转折各用掉一段快音时，用实测音高的交叉点核对是否还能独立成键', () => {
  for (const start of [320, 322, 324, 327]) {
    const end = start + 79
    const score: Phrasing = [
      [165, end, 59, 67],
      [end, 570, 57, 63],
    ]
    const notes = traceVoice(briefStep(start, end, true), score).notes
    expect(notes.map((n) => n[2])).toEqual([59, 63, 57])
    expect(Math.abs(notes[1]![0] - start)).toBeLessThanOrEqual(4)
    expect(notes[1]![1]).toBe(end)
    expect(notes[1]![1] - notes[1]![0]).toBeGreaterThanOrEqual(75)
    expect(notes[0]![1]).toBe(notes[1]![0])
  }
})

it('一晃而过的音高、缺少第二次逐键起声或中央声部不同步时不额外落键', () => {
  for (const width of [64, 79]) {
    const end = 320 + width
    const score: Phrasing = [
      [165, end, 59, 67],
      [end, 570, 57, 63],
    ]
    const side = briefStep(320, end, true)
    side.direct!.swift = signal(() => 59, []).swift
    for (const data of [
      side,
      briefStep(320, end, false),
      ...(width < 75 ? [briefStep(320, end, true)] : []),
    ])
      expect(traceVoice(data, score).notes).toEqual(score)
  }
})

function lightWord() {
  const input = signal(
    () => 64,
    [160, 340],
    (t) => (t > 307 && t < 332 ? 0.76 : 1),
  )
  input.direct = { energy: new Float32Array(600).fill(1), swift: input.swift.slice() }
  input.syllables[3 * 17] = 0.47
  input.syllables[3 * 16 + 1] = 0.56
  input.syllables[3 * 16 + 2] = 0.64
  input.articulation![17] = 2
  input.changes = new Uint8Array(51)
  input.changes[17] = 1
  input.polyphony = evidence(
    (t, k) => (k === 64 ? (t > 295 && t < 334 ? 0.43 : 0.76) : 0.08),
    (t, k) => (k === 64 && Math.abs(t - 361) < 12 ? 0.86 : 0.08),
  )
  return input
}

it('同音换字有收声、独立的逐键再起和音素变化时，不能等到音量大幅下降才落第二键', () => {
  const line: Phrasing = [[160, 450, 64, 70]]
  const notes = traceVoice(lightWord(), line).notes
  expect(notes.map((n) => n[2])).toEqual([64, 64])
  expect(Math.abs(notes[1]![0] - 340)).toBeLessThanOrEqual(18)
  expect(notes[0]![1]).toBe(notes[1]![0])
  expect(notes[1]![1]).toBe(450)
})

it('仅有音量波动、逐键峰持续不退、音高冲突或近邻换键时不额外补同键', () => {
  const line: Phrasing = [[160, 450, 64, 70]]
  const sustained = lightWord()
  sustained.articulation![17] = 1
  sustained.changes!.fill(0)
  const noRelease = lightWord()
  noRelease.syllables[3 * 16 + 1] = 0.1
  const plateau = lightWord()
  plateau.polyphony = evidence(
    (_, k) => (k === 64 ? 0.8 : 0.07),
    (t, k) => (k === 64 && t >= 338 ? 0.86 : 0.05),
  )
  const different = lightWord()
  different.direct!.swift = signal((t) => (t < 330 ? 64 : 67), []).swift
  for (const input of [sustained, noRelease, plateau, different])
    expect(traceVoice(input, line).notes).toEqual(line)
  const changing: Phrasing = [
    [160, 450, 64, 70],
    [450, 640, 67, 65],
  ]
  const linked = lightWord()
  const sound = signal((t) => (t < 450 ? 64 : 67), [])
  linked.swift = linked.direct!.swift = sound.swift
  linked.world = sound.world
  expect(traceVoice(linked, changing).notes.map((n) => n[2])).toEqual([64, 67])
})

it('换字时前字短暂下滑，后字很快收声，分别核对两侧真正唱稳的部分', () => {
  const input = lightWord()
  const slide = signal(
    (t) => 64 - Math.max(0, 1.1 - Math.abs(t - 314) / 68),
    [],
    (t) => (t < 404 ? 1 : 0),
  )
  input.swift = input.direct!.swift = slide.swift
  input.world = slide.world
  input.world.fill(0, 80)
  input.pcm = slide.pcm
  const line: Phrasing = [[160, 446, 64, 68]]
  const isolated = structuredClone(line)
  softRestarts(measure(input), isolated)
  expect(isolated).toHaveLength(2)
  const pair = traceVoice(input, line).notes
  expect(pair.map((n) => n[2])).toEqual([64, 64])
  expect(Math.abs(pair[1]![0] - 350)).toBeLessThanOrEqual(14)
})

it('音节峰早于真实字头时，不能把两次测量的中点落在无声气口里', () => {
  const input = lightWord()
  const quiet = (t: number) => t >= 345 && t < 380
  const sound = signal(
    (t) => (quiet(t) ? 0 : 64),
    [],
    (t) => (quiet(t) ? 0 : 1),
  )
  input.pcm = sound.pcm
  input.world = sound.world
  input.swift = input.direct!.swift = sound.swift
  input.polyphony = evidence(
    (t, k) => (k === 64 && !quiet(t) ? 0.76 : 0.08),
    (t, k) => (k === 64 && Math.abs(t - 380) < 12 ? 0.86 : 0.08),
  )
  const line: Phrasing = [[160, 450, 64, 70]]
  expect(traceVoice(input, line).notes).toEqual(line)
})

it('两个相距太远的弱峰不能在持续元音里拼成一次起声', () => {
  const data = signal((t) => 70 + 0.12 * Math.sin((t - 350) / 75), [165])
  data.polyphony = evidence(
    (_, k) => (k === 70 ? 0.88 : 0.04),
    (t, k) => (k === 70 && Math.abs(t - 395) < 8 ? 0.5 : 0.11),
  )
  data.articulation!.fill(1)
  data.direct = { energy: new Float32Array(600).fill(1), swift: data.swift.slice() }
  data.syllables[3 * 16] = 0.17
  const line: Phrasing = [
    [165, 350, 70, 66],
    [350, 547, 70, 68],
  ]
  expect(traceVoice(data, line).notes).toEqual([[165, 547, 70, 66]])
})
