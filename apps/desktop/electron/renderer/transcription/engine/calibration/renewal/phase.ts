import type { Spectrum } from '../../../analysis/focus.ts'
import { sampleRate, tick } from '../../input.ts'

export type Fourier = Spectrum['fft']
const size = 1024
const width = sampleRate * 0.04
const bins = size / 2 + 1
const stride = 5
export const phaseWidth = stride * 2

// 5 ms 对应 110.25 个样本。独立换算每帧，半采样时取偶数，避免分块累计偏移。
export function center(halfFrame: number) {
  const sample = (halfFrame * tick * sampleRate) / 2000
  const floor = Math.floor(sample)
  if (sample - floor === 0.5) return floor % 2 ? floor + 1 : floor
  return Math.round(sample)
}

// 以前两帧的相位速度预测当前复数频谱。只保留幅度变化和相位误差的统计量。
export function phaseReader(pcm: Int16Array, fft: Fourier) {
  const window = Float64Array.from(
    { length: width },
    (_, j) => (0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (width - 1))) / 32768,
  )
  const input = new Float32Array(size),
    real = new Float32Array(size),
    imag = new Float32Array(size)
  const prior = new Float64Array(bins * 5)
  function read(t: number, out?: Float32Array, at = 0) {
    const start = center(t) - width / 2
    for (let j = 0; j < width; j++) input[j] = (pcm[start + j] ?? 0) * window[j]!
    fft(real, imag, input, size)
    let total = 0,
      previous = 0,
      both = 0,
      error = 0,
      difference = 0,
      accel = 0,
      rise = 0,
      change = 0
    for (let j = 0; j < bins; j++) {
      const i = j * 5,
        x = real[j]!,
        y = imag[j]!,
        amplitude = Math.sqrt(x * x + y * y)
      const scale = Math.max(1e-10, amplitude),
        rx = x / scale,
        ry = y / scale
      const a = prior[i]!,
        b = prior[i + 1]!,
        old = prior[i + 2]!,
        vx = prior[i + 3]!,
        vy = prior[i + 4]!
      const dx = rx * a + ry * b,
        dy = ry * a - rx * b
      const ex = x - old * (a * vx - b * vy),
        ey = y - old * (a * vy + b * vx)
      const miss = Math.sqrt(ex * ex + ey * ey),
        step = 1 - dx * vx - dy * vy
      total += amplitude
      previous += old
      both += amplitude * old
      error += miss
      difference += Math.abs(amplitude - old)
      accel += step * amplitude * old
      if (amplitude > old) rise += miss
      change += step * amplitude
      prior[i] = rx
      prior[i + 1] = ry
      prior[i + 2] = amplitude
      prior[i + 3] = dx
      prior[i + 4] = dy
    }
    if (out) {
      const norm = Math.max(1e-9, total + previous)
      out[at] = error / norm
      out[at + 1] = difference / norm
      out[at + 2] = accel / Math.max(1e-12, both)
      out[at + 3] = rise / norm
      out[at + 4] = change / Math.max(1e-12, total)
    }
  }
  read(-2)
  read(-1)
  let t = 0
  return (out: Float32Array) => {
    read(t++, out)
    read(t++, out, stride)
  }
}
