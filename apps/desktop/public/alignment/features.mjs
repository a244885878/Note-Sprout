import { fft } from '../engine/fft.js'

// 与 Zipformer 的输入一致，16 kHz、每 10 ms 一帧、25 ms 的 Povey 窗。
// 只在当前片段计算 80 组 Mel 滤波器能量，不保留整首频谱。
const windowSize = 400
const win = Float32Array.from(
  { length: windowSize },
  (_, i) => (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 399)) ** 0.85,
)
const mel = (hz) => Math.log1p(hz / 700)
const bins = Array.from({ length: 256 }, (_, i) => {
  const pos = ((mel((i * 16000) / 512) - mel(20)) * 81) / (mel(7600) - mel(20)) - 1
  const left = Math.floor(pos)
  return { left, weight: pos - left }
})
export function features(samples, first, frames) {
  const output = new Float32Array(frames * 80)
  const real = new Float32Array(512),
    imag = new Float32Array(512),
    input = new Float32Array(512)
  const power = new Float64Array(80)
  for (let t = 0; t < frames; t++) {
    const start = (first + t) * 160 - 120
    let mean = 0
    for (let i = 0; i < windowSize; i++) {
      const j = start + i
      const k = j < 0 ? -j - 1 : j >= samples.length ? 2 * samples.length - j - 1 : j
      input[i] = samples[k] ?? 0
      mean += input[i]
    }
    mean /= windowSize
    let previous = input[0] - mean
    for (let i = 0; i < windowSize; i++) {
      const current = input[i] - mean
      input[i] = win[i] * (current - 0.97 * previous)
      previous = current
    }
    fft(real, imag, input, 512)
    power.fill(0)
    for (let i = 0; i < bins.length; i++) {
      const { left, weight } = bins[i]
      const e = real[i] ** 2 + imag[i] ** 2
      if (left >= 0 && left < 80) power[left] += (1 - weight) * e
      if (left >= -1 && left < 79) power[left + 1] += weight * e
    }
    for (let i = 0; i < 80; i++) output[t * 80 + i] = Math.log(Math.max(1.1920929e-7, power[i]))
  }
  return output
}
