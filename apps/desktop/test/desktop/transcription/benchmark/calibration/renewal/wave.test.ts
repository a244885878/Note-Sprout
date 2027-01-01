import { expect, it } from 'vitest'
import {
  center,
  type Fourier,
} from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { measures } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import {
  errorReader,
  errorWidth,
} from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/predict.ts'
import { lane } from '../../../engine/fixture.ts'

const engine = 'demucs-web/fft'
const { fft }: { fft: Fourier } = await import(/* @vite-ignore */ engine)
const edge = { repeat: 0, onset: 0, detached: false }

it('半采样取偶数，绝对帧时钟正负对称、不累计舍入偏差', () => {
  expect([-6, -2, 0, 2, 6, 8].map(center)).toEqual([-662, -220, 0, 220, 662, 882])
  expect(center(72000)).toBe(360 * 22050)
})

it('静音和直流不产生非有限量，复用同一帧不会提前读入下一帧', () => {
  const f = lane(700)
  const read = measures(f, 70, fft)
  const first = read(0, edge).slice()
  expect(first.every((v) => v === 0)).toBe(true)
  expect(read(0, { ...edge, repeat: 0.75 })[0]).toBe(0.75)
  expect(read(69, edge)).toEqual(first)
  expect(() => read(68, edge)).toThrow()
  expect(() => read(70, edge)).toThrow()
  f.pcm.fill(-32768)
  expect(measures(f, 70, fft)(69, edge).every(Number.isFinite)).toBe(true)
})

it('反相不改变波形差异，跨长间隔和逐帧读取完全相同', () => {
  const a = lane(1200, [
    { at: 255, end: 605, key: 73 },
    { at: 720, end: 840, key: 73 },
  ])
  const b = { ...a, pcm: a.pcm.map((v) => -v) }
  const sequential = measures(a, 120, fft)
  const skipped = measures(b, 120, fft)
  for (let i = 0; i < 120; i++) {
    const values = sequential(i, edge)
    if (i % 13 === 0 || i === 119) {
      expect(values.every(Number.isFinite)).toBe(true)
      expect(skipped(i, edge)).toEqual(values)
    }
  }
})

it('跨多次环形缓冲回绕后，独立窄脉冲给出可直接计算的预测残差', () => {
  const a = lane(900)
  const location = center(2 * 51)
  // 只有零延迟项非零。空白在左，唯一脉冲恰好是右窗第一个样本。
  a.pcm[location] = 16384
  const read = errorReader(a.pcm)
  const result = new Float32Array(errorWidth)
  for (let i = 0; i <= 51; i++) read(result, 0)
  const log = (r: number) => Math.log(r * 1.000001 + 1e-12)
  for (const [i, n] of [441, 882, 1764, 3528].entries()) {
    for (const j of [0, 1]) {
      const energy = j === 0 ? 0.25 / n : 1
      const offset = 4 * i + j * 2
      expect(result[offset]).toBeCloseTo(log(energy / 2) - 0.5 * (log(energy) + log(0)), 5)
      expect(result[offset + 1]).toBeCloseTo(log(energy) - log(0), 5)
    }
  }
})
