import { expect, test } from 'vitest'
import { consonants, hasSinging, vocalWindows } from '../../../public/pitch/singing.mjs'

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

test('高频周期振动不充当清辅音，无分类模型时也保留器乐判断', () => {
  const windows = Array.from({ length: 16 }, () => ({ lead: 10, share: 0.5 }))
  const voice = new Float32Array(16000)
  // 分散的高过零率信号，每一段都按同一周期重复。
  for (let start = 0; start < voice.length; start += 3200) {
    for (let i = start; i < start + 320; i++) voice[i] = i % 4 < 2 ? 0.04 : -0.04
  }
  const all = consonants(voice, windows, true)
  const attacks = consonants(voice, windows)
  expect(all).toBe(5)
  expect(attacks).toBe(0)
  const labels = new Float32Array(11 * windows.length)
  for (let i = 0; i < windows.length; i++) labels[i * 11 + 1] = 0.55
  expect(hasSinging(windows, labels, attacks, all)).toBe(false)
  expect(hasSinging(windows, undefined, attacks, all)).toBe(false)
})

test('短句需多段人声证据和咬字候选，单次高分、弓弦弱投票或纯静音都不够', () => {
  const windows = Array.from({ length: 4 }, () => ({ lead: 20, share: 0.5 }))
  const labels = new Float32Array(44)
  labels[1] = 0.5
  expect(hasSinging(windows, labels, 0, 1)).toBe(false)
  labels[12] = 0.18
  expect(hasSinging(windows, labels, 0, 1)).toBe(true)
  expect(hasSinging(windows, labels, 0)).toBe(false)
  labels[1] = 0.15
  expect(hasSinging(windows, labels, 0, 1)).toBe(false)
  expect(hasSinging(windows, labels, 1)).toBe(true)
})
