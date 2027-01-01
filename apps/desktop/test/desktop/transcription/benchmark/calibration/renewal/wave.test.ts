import { expect, it } from 'vitest'
import {
  center,
  phaseReader,
  phaseWidth,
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

it('交替的帧移不会把稳定纯音误测为相位突变，频谱功率符合差分响应', () => {
  for (const hz of [220, 440, 1000, 2000, 4000, 8000]) {
    const pcm = Int16Array.from({ length: 22050 }, (_, i) =>
      Math.round(16000 * Math.sin((2 * Math.PI * hz * i) / 22050)),
    )
    const read = phaseReader(pcm, fft)
    const x = new Float32Array(phaseWidth)
    let worst = 0,
      response = 0,
      change = 0
    for (let t = 0; t < 90; t++) {
      read(x)
      if (t < 10) continue
      worst = Math.max(worst, x[0]!, x[5]!)
      response = Math.max(response, Math.abs(x[10]! - Math.sin((Math.PI * hz) / 22050) ** 2))
      change = Math.max(change, Math.abs(x[11]!))
    }
    expect(worst).toBeLessThan(0.002)
    expect(response).toBeLessThan(0.0001)
    expect(change).toBeLessThan(0.0001)
  }
})

it('幅度不变的真正相位突变仍能留下预测误差，之后恢复平稳', () => {
  const pcm = Int16Array.from(
    { length: 22050 },
    (_, i) => Math.round(16000 * Math.sin((2 * Math.PI * 1720 * i) / 22050)) * (i < 11025 ? 1 : -1),
  )
  const read = phaseReader(pcm, fft)
  const x = new Float32Array(phaseWidth)
  let peak = 0
  for (let t = 0; t < 65; t++) {
    read(x)
    if (t >= 47 && t < 54) peak = Math.max(peak, x[0]!, x[5]!)
  }
  expect(peak).toBeGreaterThan(0.1)
  expect(x[0]).toBeLessThan(0.002)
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
