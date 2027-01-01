import { expect, it } from 'vitest'
import { pair } from '../../../engine/fixture'
import { checkRecording } from '../../../../../../electron/renderer/transcription/engine/input'
import { checkPair, exchange, restore, ratio } from './transfer'
import { isolate, matrix } from './matrix'

function inputs(k = 60) {
  const original = pair(1000, [{ at: 200, end: 800, key: k }])
  const count = Math.ceil(original.vocal.frames.pcm.length * ratio)
  const slow = pair(count / 22.05, [{ at: 200 * ratio, end: 800 * ratio, key: k - 3 }])
  return { original, slow }
}

it('切换测量时保留目标的原声、帧长、音高单位和两组复音通道', () => {
  const { original, slow } = inputs()
  const before = structuredClone(slow)
  const remap = exchange(original, slow, true)
  expect(checkRecording(remap)).toBe(1000)
  const f = remap.vocal.frames
  expect(f.pcm).toBe(original.vocal.frames.pcm)
  expect(remap.mix.frames.pcm).toBe(original.mix.frames.pcm)
  expect(f.world[100]).toBe(6000)
  expect(f.swift[64]).toBeCloseTo(60, 3)
  expect(f.swift[65]).toBeCloseTo(0.96)
  expect(f.world[1]).toBe(0)
  expect(f.swift[0]).toBe(0)
  expect(f.syllables[3 * 25 + 2]).toBeCloseTo(0.94)
  expect(f.polyphony[43 * 88 + 39]).toBe(207)
  expect(
    f.polyphony.subarray(f.polyphony.length / 2).some((v, i) => i % 88 === 39 && v === 220),
  ).toBe(true)
  expect(slow).toEqual(before)
  const moved = exchange(original, slow, false)
  expect(moved.vocal.frames.world[100]).toBe(5700)
  expect(moved.vocal.frames.polyphony[43 * 88 + 36]).toBe(207)
})

it('往返时钟不改变有效帧，边缘丢失的低音不会卷入别的键或起音层', () => {
  const { original, slow } = inputs(24)
  const moved = exchange(original, slow, false)
  const back = exchange(original, moved, true)
  expect(back.vocal.frames).toEqual(original.vocal.frames)
  const low = pair(1000, [{ at: 0, end: 1000, key: 21 }])
  const shifted = exchange(low, slow, false)
  expect(shifted.vocal.frames.polyphony.every((x) => x === 0)).toBe(true)
  expect(shifted.vocal.frames.world[10]).toBe(1800)
})

it('回到原速保留同键再起与短音，只报告存储冲突', () => {
  expect(
    restore(
      [
        [0, 30, 53],
        [30, 119, 53],
        [238, 1190, 65],
      ],
      1000,
    ),
  ).toEqual([
    [0, 25, 56],
    [25, 100, 56],
    [200, 1000, 68],
  ])
  expect(() =>
    restore(
      [
        [100, 200, 60],
        [150, 300, 61],
      ],
      300,
    ),
  ).toThrow()
  expect(() => checkPair(pair(1000), pair(1180))).toThrow()
})

it('五组对照共用完整输入，静音不能伪造有效结果', () => {
  const original = pair(1000)
  const slow = pair(Math.ceil(original.vocal.frames.pcm.length * ratio) / 22.05)
  const result = matrix(original, slow)
  expect(Object.keys(result.tracks)).toEqual([
    'paired',
    'slower',
    'analysis',
    'search',
    'roundtrip',
  ])
  for (const c of Object.values(result.checks))
    expect(c).toEqual({ verified: false, short: 0, outside: 0 })
  for (const notes of Object.values(result.tracks)) expect(notes).toEqual([])
})

it('单一测量对照只交换指定字段，两路保持同一实验条件', () => {
  const { original, slow } = inputs()
  const moved = exchange(original, slow, true)
  const cases = isolate(original, moved)
  const fields = {
    swiftRate: ['swift'],
    worldRate: ['world'],
    polyRate: ['polyphony'],
    wordRate: ['syllables', 'articulation', 'changes'],
  }
  for (const group of Object.keys(fields) as (keyof typeof fields)[]) {
    expect(checkRecording(cases[group])).toBe(1000)
    for (const lane of ['mix', 'vocal'] as const) {
      const data = cases[group][lane].frames
      for (const key of Object.keys(data) as (keyof typeof data)[]) {
        const src = fields[group].includes(key) ? moved : original
        expect(data[key]).toBe(src[lane].frames[key])
      }
    }
  }
})
