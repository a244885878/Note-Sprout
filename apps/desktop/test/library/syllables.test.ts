import { expect, test } from 'vitest'
import { syllables } from '../../src/transcribe/syllables'
import type { Onset } from '../../src/transcribe/pitch'

function evaluate(
  notes: Onset[],
  pitch: Float32Array,
  confidence: number,
  levels = new Float32Array(pitch.length).fill(0.12),
  model = pitch,
) {
  const detected = Float32Array.from({ length: Math.ceil(pitch.length / 1.6) * 2 }, (_, i) =>
    i % 2 ? confidence : model[Math.floor(i * 0.8)]!,
  )
  const pcm = Float32Array.from(
    { length: pitch.length * 80 },
    (_, i) => levels[Math.floor(i / 80)]! * Math.sin((2 * Math.PI * 220 * i) / 8000),
  )
  return syllables(notes, pitch, levels, detected, 120, pcm)
}

test('低置信度的滑入短音归到元音，清晰的快速跳进仍有独立琴键', () => {
  const notes = () => [
    { start: 0, end: 0.3, midi: 57 },
    { start: 0.3, end: 0.37, midi: 55 },
    { start: 0.37, end: 0.6, midi: 59 },
  ]
  const pitch = new Float32Array(60).fill(57).fill(55, 30, 37).fill(59, 37)
  expect(evaluate(notes(), pitch, 0.45).map((n) => n.midi)).toEqual([57, 59])
  expect(evaluate(notes(), pitch, 0.9)).toEqual(notes())
})

test('差分人声的高泛音需要模型支持，独立的高音保留', () => {
  const notes = () => [
    { start: 0, end: 0.5, midi: 57 },
    { start: 0.5, end: 0.72, midi: 85 },
    { start: 1, end: 1.4, midi: 59 },
  ]
  const pitch = new Float32Array(140).fill(57).fill(85, 50, 72).fill(59, 100)
  const low = pitch.slice().fill(57, 50, 72)
  expect(evaluate(notes(), pitch, 0.5, undefined, low)).toEqual([
    { start: 0, end: 0.72, midi: 57 },
    notes()[2],
  ])
  expect(evaluate(notes(), pitch, 0.9)).toEqual(notes())
})

test('短辅音仍能连到下一键，真实静音和换气不补音', () => {
  const notes = () => [
    { start: 0, end: 0.1, midi: 57 },
    { start: 0.25, end: 0.6, midi: 59 },
    { start: 0.9, end: 1.2, midi: 59 },
  ]
  const pitch = new Float32Array(120).fill(57).fill(59, 25)
  const levels = new Float32Array(120).fill(0.12).fill(0.02, 10, 25)
  expect(evaluate(notes(), pitch, 0.9, levels).map((n) => n.end)).toEqual([0.21, 0.6, 1.2])
  expect(evaluate(notes(), pitch, 0.9, levels.fill(0, 10, 25))).toEqual(notes())
})

test('相同拍点上重复咬字需要能量或音色证据，持续元音不跟节拍重复敲击', () => {
  const notes = () => [
    ...Array.from({ length: 12 }, (_, i) => ({ start: i / 4, end: (i + 1) / 4, midi: 57 })),
    { start: 3, end: 4, midi: 57 },
  ]
  const pitch = new Float32Array(400).fill(57)
  expect(evaluate(notes(), pitch, 0.55)).toEqual(notes())
  const levels = new Float32Array(400).fill(0.12).fill(0.02, 349, 352)
  const result = evaluate(notes(), pitch, 0.55, levels)
  expect(result).toHaveLength(14)
  expect(result.at(-1)?.start).toBeCloseTo(3.5, 1)
})
