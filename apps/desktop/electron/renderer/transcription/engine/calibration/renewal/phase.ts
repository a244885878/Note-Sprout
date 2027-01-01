import type { Spectrum } from '../../../analysis/focus.ts'
import { sampleRate, tick } from '../../input.ts'

export type Fourier = Spectrum['fft']
const size = 1024
const width = sampleRate * 0.04
const bins = size / 2 + 1
const stride = 5
export const phaseWidth = stride * 2 + 2
const radians = Float64Array.from({ length: bins }, (_, j) => (2 * Math.PI * j) / size)
// 一阶差分的功率响应归一到 [0, 1]，不需要指定某一段人声频率。
const emphasis = radians.map((value) => Math.sin(value / 2) ** 2)
const shortHop = Math.floor((tick * sampleRate) / 2000)
const rotation = [shortHop, shortHop + 1].map((hop) => ({
  cos: radians.map((w) => Math.cos(w * hop)),
  sin: radians.map((w) => Math.sin(w * hop)),
}))

// 5 ms 对应 110.25 个样本。独立换算每帧，半采样时取偶数，避免分块累计偏移。
export function center(halfFrame: number) {
  const sample = (halfFrame * tick * sampleRate) / 2000
  const floor = Math.floor(sample)
  if (sample - floor === 0.5) return floor % 2 ? floor + 1 : floor
  return Math.round(sample)
}

// 以前两帧的相位速度预测当前复数频谱。实际帧移为 110 或 111 个采样。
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
    const atSample = center(t)
    const last = center(t - 1)
    const before = last - center(t - 2)
    const expected = rotation[before - shortHop]!
    const extra = atSample - last - before
    const start = atSample - width / 2
    for (let j = 0; j < width; j++) input[j] = (pcm[start + j] ?? 0) * window[j]!
    fft(real, imag, input, size)
    let energy = 0,
      weighted = 0,
      total = 0,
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
        ux = prior[i + 3]!,
        uy = prior[i + 4]!
      let vx = ux,
        vy = uy
      if (extra !== 0) {
        // 已测相位差只包含一圈内的角度。先减去频点中心的预期转角，
        // 解出每采样的残差，再按两次帧移之差补偿。历史仍存实测值。
        const bin = radians[j]!
        const c = expected.cos[j]!,
          s = expected.sin[j]!
        const rate = bin + Math.atan2(uy * c - ux * s, ux * c + uy * s) / before
        const cos = Math.cos(rate * extra),
          sin = Math.sin(rate * extra)
        vx = ux * cos - uy * sin
        vy = uy * cos + ux * sin
      }
      const dx = rx * a + ry * b,
        dy = ry * a - rx * b
      const ex = x - old * (a * vx - b * vy),
        ey = y - old * (a * vy + b * vx)
      const miss = Math.sqrt(ex * ex + ey * ey),
        step = 1 - dx * vx - dy * vy
      energy += amplitude * amplitude
      weighted += emphasis[j]! * amplitude * amplitude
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
    return Math.fround(weighted / Math.max(1e-12, energy))
  }
  read(-2)
  read(-1)
  let t = 0
  return (out: Float32Array) => {
    const left = read(t++, out)
    const right = read(t++, out, stride)
    out[2 * stride] = (left + right) / 2
    out[2 * stride + 1] = right - left
  }
}
