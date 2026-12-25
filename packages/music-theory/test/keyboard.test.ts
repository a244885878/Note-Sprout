import { expect, test } from 'vitest'
import { frequency, keyboardMap, pianoKeys, playableMidi } from '../src'

const mapping = keyboardMap()

test('跨越两端时只折回超出琴面的音，音名不变', () => {
  for (let midi = -75; midi <= 204; midi++) {
    const moved = playableMidi(midi)
    expect(moved).toBeGreaterThanOrEqual(21)
    expect(moved).toBeLessThanOrEqual(108)
    expect(Number.isInteger((moved - midi) / 12)).toBe(true)
    if (midi < 21) expect(moved).toBeLessThan(33)
    else if (midi > 108) expect(moved).toBeGreaterThan(96)
    else expect(moved).toBe(midi)
  }
})

test('A0 到 C8 全部 88 键，可通过七档移区覆盖', () => {
  expect(pianoKeys.at(0)?.note).toBe('A0')
  expect(pianoKeys.at(-1)?.note).toBe('C8')
  expect(pianoKeys.filter((key) => key.black)).toHaveLength(36)
  expect(pianoKeys.filter((key) => !key.black)).toHaveLength(52)
  const covered = new Set(
    [-3, -2, -1, 0, 1, 2, 3].flatMap((shift) => keyboardMap(shift).map((key) => key.midi)),
  )
  expect([...covered]).toEqual(Array.from({ length: 88 }, (_, i) => i + 21))
  expect(keyboardMap(-3).at(0)?.label).toBe('N')
  expect(keyboardMap(3).at(-1)?.label).toBe('I')
  for (const bad of [-4, 4, 0.5, NaN]) expect(() => keyboardMap(bad)).toThrow(RangeError)
})

test('C3 到 E5 有 29 个独立键，黑白键不共享修饰键', () => {
  expect(new Set(mapping.map((key) => key.code)).size).toBe(29)
  expect(mapping.filter((key) => key.black)).toHaveLength(12)
  expect(mapping.at(0)?.note).toBe('C3')
  expect(mapping.at(-1)?.note).toBe('E5')
  expect(mapping.find((key) => key.code === 'KeyQ')?.note).toBe('C4')
})

test.each([
  ['QET', [60, 64, 67]],
  ['Q3T', [60, 63, 67]],
  ['579', [66, 70, 73]],
])('和弦 %s 同时映射三个音', (keys, pitches) => {
  const notes = Array.from(keys, (label) => mapping.find((k) => k.label === label)?.midi)
  expect(notes).toEqual(pitches)
})

test('标准音 A4 和八度关系', () => {
  expect(frequency(69)).toBe(440)
  expect(frequency(60)).toBeCloseTo(261.626, 3)
  expect(frequency(72)).toBeCloseTo(2 * frequency(60))
})

test.each([
  ['C', 'E3', 164.814],
  ['V', 'F3', 174.614],
  ['T', 'G4', 391.995],
] as const)('默认音区物理键 %s 对应 %s', (label, note, hz) => {
  const key = mapping.find((k) => k.code === 'Key' + label)!
  expect(key.note).toBe(note)
  expect(frequency(key.midi)).toBeCloseTo(hz, 3)
})
