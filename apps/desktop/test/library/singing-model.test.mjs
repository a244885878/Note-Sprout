import { expect, test } from 'vitest'
import { hasSinging, vocalWindows } from '../../public/pitch/singing.mjs'

test('长前奏之后的歌声仍参与判断，单独一次高分或擦弦声不会当成演唱', () => {
  const size = 7800
  const voice = new Float32Array(64 * size).fill(0.001)
  voice.fill(0.12, 40 * size)
  const bass = new Float32Array(voice.length).fill(0.08)
  const empty = new Float32Array(voice.length)
  const windows = vocalWindows({ voice, harmony: empty, rhythm: empty, bass })
  expect(windows.length).toBe(12)
  expect(windows[0].start).toBeGreaterThanOrEqual(40 * size)
  const labels = new Float32Array(windows.length * 11)
  labels[1] = 0.9
  expect(hasSinging(windows, labels, 8)).toBe(false)
  labels[12] = 0.92
  expect(hasSinging(windows, labels, 1)).toBe(false)
  expect(hasSinging(windows, labels, 5)).toBe(true)
  expect(hasSinging(windows, undefined, 5)).toBe(true)
  expect(hasSinging(windows, undefined, 0)).toBe(false)
  expect(vocalWindows({ voice: empty, bass, rhythm: empty, harmony: empty })).toEqual([])
})
