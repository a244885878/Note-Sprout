import { it, expect } from 'vitest'
import {
  errorReader,
  errorWidth,
  textureWidth,
} from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/predict.ts'
import {
  measures,
  width,
} from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import {
  prepare,
  transcribeRenewal,
} from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import { pair } from '../../../engine/fixture.ts'
import { examples } from '../renewal/examples.ts'
import { split } from './rows.ts'

const engine = 'demucs-web/fft'
const { fft } = await import(/* @vite-ignore */ engine)
const edge = { repeat: 0.4, onset: 0.6, detached: false }

it('共用一个环形缓冲与五条独立偏移、先在原始首尾补齐的信号相同', () => {
  const pcm = Int16Array.from({ length: 22201 }, (_, i) =>
    Math.round(14000 * Math.sin(i * 0.127 + 0.000013 * i * i)),
  )
  const next = errorReader(pcm, true)
  const combined = new Float32Array(errorWidth + textureWidth)
  const old = new Float32Array(errorWidth)
  const read = errorReader(pcm)
  // 前后各补 20 帧，保证首尾、半采样取整和多次回绕都能独立核对。
  const offsets = [-88, -44, 0, 44, 88].map((shift) => {
    const padded = Int16Array.from(
      { length: pcm.length + 8820 },
      (_, i) => pcm[Math.max(0, Math.min(pcm.length - 1, i - 4410 + shift))]!,
    )
    const part = errorReader(padded)
    const data = new Float32Array(errorWidth)
    for (let i = 0; i < 20; i++) part(data, 0)
    return () => {
      part(data, 0)
      return data
    }
  })
  let peak = 0
  for (let i = 0; i < 101; i++) {
    next(combined, 0)
    read(old, 0)
    expect(combined.subarray(0, errorWidth)).toEqual(old)
    const obs = offsets.map((fn) => fn())
    for (let j = 0; j < textureWidth; j++) {
      const x = obs.map((v) => v[4 * j + 2]!)
      // 用离散正交多项式的二至四阶分量复算去掉常量和一次项后的能量。
      const energy = (row: number[]) =>
        row.reduce((a, b, i) => a + b * x[i]!, 0) ** 2 / row.reduce((a, b) => a + b * b, 0)
      const residual =
        energy([2, -1, -2, -1, 2]) + energy([-1, 2, 0, -2, 1]) + energy([1, -4, 6, -4, 1])
      const actual = combined[errorWidth + j]!
      expect(actual).toBeCloseTo(Math.fround(Math.sqrt(residual / 5)), 6)
      peak = Math.max(peak, actual)
    }
  }
  expect(peak).toBeGreaterThan(0)
})

it('常量输入没有帧内起伏，反相、跳读及同帧重复取值不改变读数', () => {
  const input = pair(700, [{ at: 80, end: 465, key: 63 }]).vocal.frames
  const a = measures(input, 70, fft, undefined, true)
  const b = measures({ ...input, pcm: input.pcm.map((v) => -v) }, 70, fft, undefined, true)
  for (let i = 0; i < 70; i++) {
    const r = a(i, edge).slice()
    if (i % 12 === 0 || i === 69) expect(b(i, edge)).toEqual(r)
    expect(a(i, { ...edge, repeat: 0.1 }).subarray(width)).toEqual(r.subarray(width))
  }
  for (const value of [0, -32768, 32767]) {
    input.pcm.fill(value)
    const f = measures(input, 70, fft, undefined, true)
    for (const i of [0, 34, 69])
      expect(f(i, edge).subarray(width)).toEqual(new Float32Array(textureWidth))
  }
})

it('训练只多出组首和帧内列，旧标签、测量和遮蔽完全保留', () => {
  const input = pair(700, [{ at: 0, end: 640, key: 62 }])
  const take = (wide: boolean) =>
    examples(
      input,
      [
        [0, 300, 62],
        [300, 490, 62],
        [490, 620, 62],
      ],
      [{ start: 0, end: 650, ignore: [[450, 520]] }],
      fft,
      wide,
    )
  const narrow = take(false)
  const wide = take(true)
  const { renewal, texture } = split(wide)
  expect(renewal.equals(Buffer.from(narrow.buffer))).toBe(true)
  const grouped = new Float32Array(Uint8Array.from(texture).buffer)
  const columns = 1 + width + textureWidth
  expect(grouped.length).toBe((wide.length / columns) * (columns + 1))
  for (let i = 0; i < grouped.length; i += columns + 1) expect(grouped[i]).toBe(Number(i === 0))
  expect(grouped.filter((_, i) => i % (columns + 1) !== 0)).toEqual(wide)
  expect(() => split(wide.slice(1))).toThrow()
  expect(() => split(new Float32Array())).toThrow()
})

it('帧内校准单独影响同键证据，零系数逐音复现，拒绝缺项和非有限值', () => {
  const input = pair(700, [{ at: 100, end: 560, key: 62 }])
  const base = { pitch: [0, 0, 0, 0], renewal: new Array<number>(width + 1).fill(0) }
  const predict = (texture: number[]) => transcribeRenewal(input, { ...base, texture }, fft)
  expect(predict([0, 0, 0, 0, 0])).toEqual(transcribeRenewal(input, base, fft))
  const texture = [0, 1, 1, 1, 1]
  const { e } = prepare(input, { ...base, texture }, fft)
  const read = measures(input.vocal.frames, 70, fft, undefined, true)
  for (const i of [0, 10, 45, 56, 69]) {
    const expected = read(i, edge)
      .subarray(width)
      .reduce((sum, v) => sum + v, 0)
    expect(e.renewal!(i, edge)).toBeCloseTo(expected, 9)
  }
  expect(() => predict([])).toThrow(/帧内/)
  expect(() => predict([0, 0, 0, NaN, 0])).toThrow(/帧内/)
  expect(() => prepare(input, { ...base, texture }, fft, AbortSignal.abort())).toThrow()
})
