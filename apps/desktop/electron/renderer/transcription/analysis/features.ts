import type { Spectrum } from './focus'

// 原声和中央人声都以同一个采样原点转换。320 个相位对应 16 kHz / 22.05 kHz。
// 先低通，避免高频齿音在降采样后落到基频和元音频段。
function phases() {
  const cutoff = 15200 / 22050
  return Array.from({ length: 320 }, (_, i) => {
    const values = new Float64Array(32)
    let total = 0
    for (let j = 0; j < values.length; j++) {
      const x = (j - 15 - i / 320) * Math.PI
      const tap = (x === 0 ? cutoff : Math.sin(cutoff * x) / x) * (0.5 + 0.5 * Math.cos(x / 16))
      values[j] = tap
      total += tap
    }
    return values.map((x) => x / total)
  })
}

export function resample(x: Int16Array | Float32Array) {
  const result = new Float32Array(Math.floor((x.length * 320) / 441))
  const scale = x instanceof Int16Array ? 1 / 32768 : 1
  const weights = phases()
  for (let i = 0; i < result.length; i++) {
    const t = i * 441,
      first = Math.floor(t / 320) - 15
    const kernel = weights[t % 320]!
    let sum = 0
    for (let j = 0; j < kernel.length; j++) sum += (x[first + j] ?? 0) * kernel[j]!
    result[i] = sum * scale
  }
  return result
}

// 与检查点的 80 个 Slaney 梅尔滤波器使用相同的三角面积归一化。
function filters() {
  const step = Math.log(6.4) / 27
  const hz = Array.from({ length: 82 }, (_, i) => {
    const m = (i * (15 + Math.log(8) / step)) / 81
    return m < 15 ? (m * 200) / 3 : 1000 * Math.exp((m - 15) * step)
  })
  return Array.from({ length: 80 }, (_, i) => {
    const l = hz[i]!,
      c = hz[i + 1]!,
      r = hz[i + 2]!
    const first = Math.ceil((l * 1024) / 16000),
      last = Math.floor((r * 1024) / 16000)
    const weights = Float32Array.from({ length: last - first + 1 }, (_, j) => {
      const f = ((j + first) * 16000) / 1024
      return (2 / (r - l)) * Math.max(0, Math.min((f - l) / (c - l), (r - f) / (r - c)))
    })
    return { first, weights }
  })
}

export function spectrogram(x: Float32Array, spectrum: Spectrum) {
  const frames = 1 + Math.floor(x.length / 320)
  const result = new Float32Array(frames * 80)
  const w = spectrum.getHannWindow(1024),
    bands = filters()
  const input = new Float32Array(1024),
    real = new Float32Array(1024),
    imag = new Float32Array(1024)
  let max = -100
  for (let i = 0; i < frames; i++) {
    for (let j = 0; j < 1024; j++) {
      const index = Math.abs(i * 320 - 512 + j)
      input[j] = (x[index < x.length ? index : 2 * x.length - index - 2] ?? 0) * w[j]!
    }
    spectrum.fft(real, imag, input, 1024)
    for (let j = 0; j <= 512; j++) real[j] = real[j]! ** 2 + imag[j]! ** 2
    for (const [k, { first, weights }] of bands.entries()) {
      let power = 0
      for (let j = 0; j < weights.length; j++) power += real[first + j]! * weights[j]!
      const db = 10 * Math.log10(Math.max(1e-10, power))
      result[80 * i + k] = db
      max = Math.max(max, db)
    }
  }
  for (let i = 0; i < result.length; i++) result[i] = Math.max(result[i]!, max - 80)
  return result
}
