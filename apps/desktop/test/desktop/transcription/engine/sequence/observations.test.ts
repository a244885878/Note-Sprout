import { expect, it } from 'vitest'
import { pair } from '../fixture'
import {
  layout,
  observations,
} from '../../../../../electron/renderer/transcription/engine/sequence/observations'
import {
  readModel,
  transcribeSequence,
} from '../../../../../electron/renderer/transcription/engine/sequence/transcribe'

it('左端、滑窗循环和非整帧末尾与直接逐帧求均值一致', () => {
  for (const ms of [30, 87, 901]) {
    const input = pair(ms)
    const f = input.vocal.frames
    f.world.forEach((_, i) => {
      f.world[i] = 6000 + ((i * 47) % 101)
    })
    f.changes.forEach((_, i) => {
      f.changes[i] = Number(i % 3 === 1)
    })
    let count = 0
    observations(input, 'vocal', (length) => (frame, common, keys) => {
      expect(frame).toBe(count++)
      expect(common).toHaveLength(41)
      expect(keys).toHaveLength(88 * 16)
      expect(common[0]).toBe(1)
      const limits = [-12, -4, 0, 4, 12]
      for (let part = 0; part < 4; part++) {
        const a = limits[part]!,
          b = limits[part + 1]!
        let activity = 0,
          support = 0
        for (let j = a; j < b; j++) {
          const at = Math.max(0, Math.min(length - 1, frame + j)) * 10 + 5
          const midi = f.world[Math.min(Math.round(at / 5), f.world.length - 1)]! / 100
          support += 1 - Math.abs(midi - 60)
          activity += f.changes[Math.min(Math.round(at / 20), f.changes.length - 1)]!
        }
        expect(common[8 + part * 10]).toBeCloseTo(activity / (b - a), 6)
        expect(keys[39 * 16 + part * 4 + 1]).toBeCloseTo(support / (b - a), 6)
      }
    })
    expect(count).toBe(Math.ceil(f.pcm.length / 220.5))
  }
})

it('人声单路不读混音特征，双路的两组键位按同一时间轴独立保留', () => {
  const input = pair(100, [{ at: 0, end: 120, key: 59 }], [{ at: 0, end: 120, key: 81 }])
  observations(input, 'paired', () => (_, common, keys) => {
    expect(common).toHaveLength(81)
    for (const [key, a, b] of [
      [59, 1, 0],
      [81, 0, 1],
    ] as const) {
      expect(keys[(key - 21) * 32 + 1]).toBe(a)
      expect(keys[(key - 21) * 32 + 17]).toBe(b)
    }
  })
  observations(input, 'vocal', () => (_, __, keys) => {
    expect(keys[(81 - 21) * 16 + 1]).toBe(0)
    expect(keys[(59 - 21) * 16 + 1]).toBe(1)
  })
})

function model() {
  const { common, perKey } = layout('vocal')
  const weights = Array<number>((common + perKey) * 3 + 2).fill(0)
  weights[0] = -1
  weights[1] = -1
  weights[3 * (common + 9)] = 2
  return { version: 1, sources: 'vocal', weights }
}

it('同一权重可平移到完整键盘，混音变化不影响单路，静音不生成演奏', () => {
  const m = model()
  for (const key of [21, 46, 63, 84, 108]) {
    const input = pair(100, [{ at: 0, end: 120, key }], [{ at: 0, end: 120, key: 49 }])
    expect(transcribeSequence(input, m).notes).toEqual([[0, 100, key]])
  }
  expect(transcribeSequence(pair(100), m).notes).toEqual([])
})

it('拒绝残缺、不匹配和非有限模型，不能无声回退', () => {
  const m = model()
  const snapshot = readModel(m)
  m.weights[0] = NaN
  expect(snapshot.weights[0]).toBe(-1)
  for (const data of [
    null,
    m,
    { ...m, version: 2 },
    { ...m, sources: 'other' },
    { ...snapshot, sources: 'paired' },
    { ...m, weights: new Array(m.weights.length) },
    { ...m, weights: [...m.weights.slice(1), Infinity] },
  ]) {
    expect(() => readModel(data)).toThrow()
  }
})

it('开始和处理中均可取消，拒绝错位输入', () => {
  const input = pair(1600)
  const stop = new AbortController()
  expect(() =>
    observations(
      input,
      'vocal',
      () => (i) => {
        if (i === 2) stop.abort()
      },
      stop.signal,
    ),
  ).toThrow()
  expect(() => transcribeSequence(input, model(), stop.signal)).toThrow()
  input.mix.origin = 1
  expect(() => transcribeSequence(input, model())).toThrow()
})
