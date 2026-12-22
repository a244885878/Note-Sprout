import { expect, test } from 'vitest'
import { keyboardMap, planOctaves } from '../src'

test('原音区够用就保留，下一小节跨度越界时提前换区', () => {
  expect(
    planOctaves([
      [48, 76],
      [72, 77, 84],
      [60, 64],
      [59, 60],
    ]),
  ).toEqual([0, 0, 1, 1, 1, 1, 1, 0, 0])
})

test('同一小节跨越 88 键仍可按旋律顺序换区，极限音高也不移调', () => {
  const pitches = [21, 50, 53, 108, 107, 21, ...Array.from({ length: 88 }, (_, i) => i + 21)]
  const shifted = planOctaves([pitches])
  expect(shifted).toHaveLength(pitches.length)
  for (const [index, pitch] of pitches.entries()) {
    expect(keyboardMap(shifted[index]).some((key) => key.midi === pitch)).toBe(true)
  }
  expect(planOctaves([[], []])).toEqual([])
  expect(() => planOctaves([[20]])).toThrow(RangeError)
  expect(() => planOctaves([[109]])).toThrow(RangeError)
})
