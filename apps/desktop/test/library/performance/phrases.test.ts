import { expect, test } from 'vitest'
import { centerSyllables, repeatedKeys } from '../../../src/transcribe/layers/repetition'
import { layeredEntries, recoverAccents } from '../../../src/transcribe/vocal/articulation'
import { dynamics } from '../../../src/transcribe/arrangement/dynamics'
import { vocalAttack } from '../../../src/transcribe/vocal/lead'

test('叠唱首字先于稳定基音出现时按收音分字，吸气、滑入和独唱不提前', () => {
  const model = Float32Array.from({ length: 180 }, (_, i) => (i % 2 ? 0.8 : i % 4 ? 57 : 45))
  const levels = new Float32Array(140).fill(0.16, 47)
  levels[58] = 0.04
  levels[84] = 0.05
  const wave = Float32Array.from(
    { length: 11200 },
    (_, i) => Math.sin((i * 220 * Math.PI) / 4000) * levels[Math.floor(i / 80)]!,
  )
  const frames = new Float32Array(140).fill(57, 60)
  function run(pcm = wave, detected = model, pitch = frames) {
    const keys = [
      { midi: 57, start: 0.6, end: 0.74 },
      { midi: 58, start: 0.74, end: 0.96 },
      { midi: 58, start: 0.96, end: 1.16 },
    ]
    layeredEntries(keys, pitch, levels, detected, pcm, 136)
    return keys.map((n) => [n.start, n.end, n.midi])
  }
  expect(run()).toEqual([
    [0.47, 0.59, 57],
    [0.59, 0.85, 58],
    [0.85, 1.16, 58],
  ])
  const original = [
    [0.6, 0.74, 57],
    [0.74, 0.96, 58],
    [0.96, 1.16, 58],
  ]
  expect(run(wave.map((_, i) => (i % 2 ? 0.16 : -0.16)))).toEqual(original)
  expect(
    run(
      wave,
      model.map((n, i) => (i % 2 ? n : 57)),
    ),
  ).toEqual(original)
  expect(run(wave, model, frames.slice().fill(52, 47, 60))).toEqual(original)
  levels[58] = 0.14
  expect(run()).toEqual([
    [0.47, 0.74, 57],
    [0.74, 0.96, 58],
    [0.96, 1.16, 58],
  ])
})

test('字间有收音且相邻半音各自停稳时补回第二键，连续拖腔与颤音不拆', () => {
  const note = [{ midi: 60, start: 0.1, end: 0.6 }]
  const levels = new Float32Array(70).fill(0.16)
  const pitch = new Float32Array(70).fill(61).fill(60, 35)
  const model = Float32Array.from({ length: 90 }, (_, i) => (i % 2 ? 0.9 : i < 44 ? 61 : 60))
  const split = () => centerSyllables(note, 120, pitch, levels, model)
  expect(split()).toEqual(note)
  levels[35] = 0.03
  expect(split()).toEqual(note)
  model[45] = 0.28
  expect(split()).toEqual([
    { midi: 61, start: 0.1, end: 0.35 },
    { midi: 60, start: 0.35, end: 0.6 },
  ])
  pitch.fill(60)
  expect(split()).toEqual(note)
  for (let i = 0; i < pitch.length; i++) pitch[i] = 60.5 + 0.65 * Math.sin((2 * Math.PI * i) / 14)
  expect(split()).toEqual(note)
})

test('重弹后独立定音，只改有稳定证据的字，不把低八度伴唱搬到主声部', () => {
  const keys = [0, 1, 2].map((i) => ({ midi: 60, start: i / 4, end: (i + 1) / 4 }))
  const pitch = new Float32Array(80).fill(60).fill(59, 25, 50)
  const levels = new Float32Array(80).fill(0.15)
  const model = Float32Array.from({ length: 100 }, (_, i) =>
    i % 2 ? 0.91 : i >= 32 && i < 62 ? 59 : 60,
  )
  const center = () => centerSyllables(keys, 120, pitch, levels, model).map((n) => n.midi)
  expect(center()).toEqual([60, 59, 60])
  expect(keys[1]!.midi).toBe(60)
  pitch.fill(60, 25, 50)
  expect(center()).toEqual([60, 60, 60])
  pitch.fill(48, 25, 50)
  for (let i = 32; i < 62; i += 2) model[i] = 48
  expect(center()).toEqual([60, 60, 60])
})

test('快速回转轻带，重新发音时保留更多字头力度', () => {
  const play = (dip: number) => {
    const notes = [60, 62, 60, 64].map((midi, i) => ({
      midi,
      start: i / 8,
      end: (i + 1) / 8,
      velocity: 82,
    }))
    const levels = new Float32Array(55).fill(0.15)
    levels[13] = dip
    dynamics(notes, 120, 0, undefined, levels)
    return notes[1]!.velocity
  }
  expect(play(0.15)).toBeLessThan(play(0.01))
})

test('滑尾和长擦音连在一起时，等到元音再落键并保留后一个轻读字', () => {
  const notes = () => [
    { midi: 57, start: 0.1, end: 0.4 },
    { midi: 59, start: 0.4, end: 0.56 },
    { midi: 59, start: 0.6, end: 1 },
  ]
  const levels = new Float32Array(120).fill(0.15).fill(0.02, 46, 60)
  levels[81] = 0.06
  const pitch = new Float32Array(120).fill(59).fill(0, 46, 60)
  const pcm = Float32Array.from({ length: 9600 }, (_, i) =>
    i >= 46 * 80 && i < 60 * 80
      ? 0.02 * (i % 2 ? 1 : -1)
      : 0.15 * Math.sin((i * 247 * 2 * Math.PI) / 8000),
  )
  const result = repeatedKeys(notes(), 136, pcm, levels, pitch)
  expect(result).toEqual([
    { midi: 57, start: 0.1, end: 0.46 },
    { midi: 59, start: 0.52, end: 0.81 },
    { midi: 59, start: 0.81, end: 1 },
  ])
  expect(repeatedKeys(notes(), 136, pcm.slice().fill(0, 46 * 80, 60 * 80), levels, pitch)).toEqual(
    notes(),
  )
  expect(repeatedKeys(notes(), 136, pcm, levels.slice().fill(0.15, 80), pitch)).toEqual(notes())
})

test('换气前的弱尾声不抢下一字的起音，真弱起和持续音保留原位', () => {
  const note = { midi: 57, start: 0.1, end: 0.5 }
  const pitch = new Float32Array(50).fill(57, 18)
  const levels = new Float32Array(50).fill(0.02).fill(0.14, 18)
  levels[10] = 0.07
  const attack = (p: Float32Array, v: Float32Array, confidence = 0.8) => {
    const copy = { ...note }
    vocalAttack(copy, p, v, () => confidence)
    return copy.start
  }
  expect(attack(pitch, levels)).toBe(0.18)
  expect(attack(pitch, levels, 0.48)).toBe(0.1)
  expect(attack(pitch, levels.slice().fill(0.02, 0, 18))).toBe(0.1)
  expect(attack(pitch.slice().fill(57), levels)).toBe(0.1)
})

test('叠唱末字必须同时有双声部、再起音和主唱基音，不能在换气中盲目补键', () => {
  const notes = [
    { midi: 57, start: 0.1, end: 0.35 },
    { midi: 59, start: 0.87, end: 1.1 },
  ]
  const levels = new Float32Array(112).fill(0.15, 10, 35).fill(0.03, 35, 44).fill(0.14, 44, 61)
  const pitch = new Float32Array(112).fill(57, 43, 47)
  const model = Float32Array.from({ length: 140 }, (_, i) => (i % 2 ? 0.6 : i % 4 ? 57 : 45))
  expect(recoverAccents(notes, pitch, levels, model)).toEqual([
    notes[0],
    { midi: 57, start: 0.44, end: 0.61 },
    notes[1],
  ])
  expect(recoverAccents(notes, pitch, levels.slice().fill(0.12, 35, 44), model)).toEqual(notes)
  expect(recoverAccents(notes, pitch.slice().fill(45), levels, model)).toEqual(notes)
  const low = model.map((n, i) => (i % 2 ? n : 45))
  expect(recoverAccents(notes, pitch, levels, low)).toEqual(notes)
})

test('乐句力度保留起止与音高，落脚音有支撑，同音弱拍与句尾收轻', () => {
  const notes = [60, 60, 62, 64, 67, 64, 62, 60].map((midi, i) => ({
    midi,
    start: i / 4,
    end: i / 4 + 0.24,
    velocity: 78,
  }))
  const original = notes.map((n) => ({ ...n }))
  dynamics(notes, 120, 0)
  expect(notes.map((n) => ({ ...n, velocity: 78 }))).toEqual(original)
  const values = notes.map((n) => n.velocity)
  expect(values[1]).toBeLessThan(values[0]!)
  expect(values[4]).toBe(Math.max(...values))
  expect(values[7]).toBeLessThan(values[6]!)
  const loud = original.map((n) => ({ ...n, velocity: 98 }))
  dynamics(loud, 120, 0)
  expect(loud).toEqual(notes)
  dynamics(original, 120, 0, () => true)
  expect(original[4]!.velocity).toBeGreaterThan(values[4]!)
})

test('滑入远离实际落键时，让钢琴等到主音附近再弹，原来的起止不反复挪动', () => {
  const note = { midi: 57, start: 0.2, end: 0.6 }
  const levels = new Float32Array(60).fill(0.15)
  const pitch = new Float32Array(60).fill(45).fill(57, 36)
  vocalAttack(note, pitch, levels, () => 0.78)
  expect(note).toEqual({ midi: 57, start: 0.33, end: 0.6 })
  vocalAttack(note, pitch, levels, () => 0.78)
  expect(note.start).toBe(0.33)
})

test('同音漏字要核对本次录音，改唱、持续长音和一侧没有基音都不复制另一遍按键', () => {
  const notes = () => [
    { midi: 57, start: 0.75, end: 1 },
    { midi: 57, start: 1, end: 1.25 },
    { midi: 57, start: 4.75, end: 5.25 },
  ]
  const levels = Float32Array.from({ length: 600 }, (_, i) =>
    i % 400 >= 97 && i % 400 < 103 ? 0.03 : 0.13,
  )
  const wave = (different = false) =>
    Float32Array.from({ length: 48000 }, (_, i) => {
      const f = different && i > 32000 ? 330 : 220
      return levels[Math.floor(i / 80)]! * Math.sin((i * f * 2 * Math.PI) / 8000)
    })
  const pitch = new Float32Array(600).fill(57)
  const normal = () => repeatedKeys(notes(), 120, wave(), levels, pitch)
  expect(normal().map((n) => n.start)).toEqual([0.75, 1, 4.75, 5])
  expect(normal().at(-1)!.end).toBe(5.25)
  expect(repeatedKeys(notes(), 120, wave(true), levels, pitch)).toEqual(notes())
  expect(repeatedKeys(notes(), 120, wave(), levels, pitch.slice().fill(0, 500))).toEqual(notes())
  expect(repeatedKeys(notes(), 120, wave(), levels.slice().fill(0.13), pitch)).toEqual(notes())
})

test('持续稳定的同音拖腔不在弱尾部分音，清晰的第二字继续按键', () => {
  const input = () => [
    { midi: 57, start: 0, end: 0.4 },
    { midi: 57, start: 0.4, end: 0.6 },
  ]
  const levels = new Float32Array(60).fill(0.18).fill(0.07, 40)
  const pitch = new Float32Array(60).fill(57)
  const pcm = Float32Array.from(
    { length: 4800 },
    (_, i) => 0.14 * Math.sin((i * 220 * 2 * Math.PI) / 8000),
  )
  expect(repeatedKeys(input(), 120, pcm, levels, pitch)).toEqual([{ midi: 57, start: 0, end: 0.6 }])
  levels.fill(0.01, 38, 42)
  expect(repeatedKeys(input(), 120, pcm, levels, pitch)).toEqual(input())
})
