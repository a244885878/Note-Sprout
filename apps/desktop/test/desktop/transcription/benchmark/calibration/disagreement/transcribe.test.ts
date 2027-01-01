import { expect, it } from 'vitest'
import {
  nativeFrame,
  width,
} from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/measure.ts'
import {
  calibrateDisagreement,
  transcribeDisagreement,
} from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/transcribe.ts'
import { width as transition } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/context.ts'
import { width as renewal } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribeTransition } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/transcribe.ts'
import {
  gather,
  pitchGain,
} from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import { keys, lowestKey } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { pair } from '../../../engine/fixture.ts'

const engine = 'demucs-web/fft'
const { fft }: { fft: Fourier } = await import(/* @vite-ignore */ engine)
const input = () => pair(1000, [{ at: 0, end: 1000, key: 63 }])
const weights = Array<number>(width + keys).fill(0)
const model = {
  pitch: [0, 0, 0, 0],
  renewal: Array<number>(renewal + 1).fill(0),
  transition: Array<number>(transition + 1).fill(0),
  disagreement: weights,
}

it('整段分歧改变键间相对证据，原有候选、每帧最高分和非分歧帧不变', () => {
  const r = input(),
    f = new Float32Array(400)
  for (let i = 0; i < 100; i++) f.set([i < 15 || i === 50 || i >= 85 ? 68 : 63, 1, 0, 0], i * 4)
  const e = gather(r, 1000)
  const scores = e.scores.slice()
  const proposals = structuredClone(e.proposals)
  const read = (values: Float32Array, i: number) => values.subarray(i * keys, (i + 1) * keys)
  calibrateDisagreement(r.vocal.frames, e, f, weights)
  expect(e.proposals).toEqual(proposals)
  const delta = (at: number, key: number) => {
    const j = key - lowestKey
    return read(e.scores, at)[j]! - read(scores, at)[j]!
  }
  const difference = (at: number) => delta(at, 68) - delta(at, 63)
  expect(difference(10)).toBeGreaterThan(0)
  expect(difference(50)).toBeLessThan(difference(10))
  // 逐窗重算，覆盖首尾延拓、单帧分歧和复用缓冲，不用滚动求和。
  for (let i = 0; i < 100; i++) {
    const before = read(scores, i),
      after = read(e.scores, i)
    expect(Math.max(...after)).toBeCloseTo(Math.max(...before), 6)
    if (f[i * 4] === 63) {
      expect(after).toEqual(before)
      continue
    }
    const row = new Float32Array(keys)
    let sum = 0
    for (let t = i - 4; t < i + 4; t++) {
      const at = Math.min(99, Math.max(0, t))
      nativeFrame(f, at, row)
      const original = e.vocal.points[at]!.pitch
      const support = (key: number) => row[key - lowestKey]! - original[key - lowestKey]!
      sum += support(68) - support(63)
    }
    const p = e.vocal.points[i]!
    expect(difference(i)).toBeCloseTo(p.quiet ? 0 : (sum / 8) * 0.5 * pitchGain * p.presence, 5)
  }
})
it('两路相同或复测没有发声观测时，完全复现原换键路径，取消和错误参数中止', () => {
  const r = input(),
    f = new Float32Array(400)
  for (let i = 0; i < 50; i++) f.set([63, 1, 0, 0], 4 * i)
  const before = f.slice()
  expect(transcribeDisagreement(r, model, f, fft)).toEqual(transcribeTransition(r, model, f, fft))
  expect(f).toEqual(before)
  for (const w of [[], [NaN, ...weights.slice(1)]]) {
    expect(() => transcribeDisagreement(r, { ...model, disagreement: w }, f, fft)).toThrow()
  }
  expect(() => transcribeDisagreement(r, model, f.subarray(1), fft)).toThrow()
  expect(() => transcribeDisagreement(r, model, f, fft, AbortSignal.abort())).toThrow()
})
it('对有分歧的测量使用训练所得的方向，静音帧不靠复测获得收益', () => {
  const r = input(),
    f = new Float32Array(400)
  for (let i = 0; i < 100; i++) f.set([67, 1, 0, 0], 4 * i)
  const read = (s: number, index = 0) => {
    const e = gather(r, 1000)
    e.vocal.points[45]!.quiet = true
    const before = e.scores.slice()
    const w = weights.slice()
    w[index] = s
    calibrateDisagreement(r.vocal.frames, e, f, w)
    expect(e.scores.slice(45 * keys, 46 * keys)).toEqual(before.slice(45 * keys, 46 * keys))
    return e.scores[51 * keys + 67 - lowestKey]! - e.scores[51 * keys + 63 - lowestKey]!
  }
  expect(read(6)).toBeGreaterThan(read(-6))
  // 当前首选相距四个半音。其他距离的偏差不能影响这一对。
  expect(read(6, width + 4)).toBe(read(6))
  expect(read(6, width + 3)).toBe(read(0))
  expect(read(6, width + 5)).toBe(read(0))
  expect(read(6, 1)).toBeCloseTo(read(6 * Math.log1p(4)), 6)
})
