import type { Phrasing } from '../../../../src/library/score/phrasing'

export type Spectrum = {
  getHannWindow: (n: number) => Float32Array
  fft: (real: Float32Array, imaginary: Float32Array, input: Float32Array, n: number) => void
  ifft: (
    out: Float32Array,
    imaginary: Float32Array,
    real: Float32Array,
    imag: Float32Array,
    n: number,
  ) => void
}

// 只对测量副本做中侧声道分离。双声道近乎相同、独唱明显偏在一侧时
// 不假定中央就是主唱，更不能因此把整段唱词删掉。
export function centered(pcm: Int16Array, side: Int16Array, notes: Phrasing) {
  if (pcm.length !== side.length) throw new Error('声道长度不一致')
  const ratios: number[] = []
  for (const [start, end] of notes) {
    let mid = 0,
      wide = 0
    for (
      let k = Math.round(start * 22.05);
      k < Math.min(pcm.length, Math.round(end * 22.05));
      k += 4
    ) {
      mid += pcm[k]! ** 2
      wide += side[k]! ** 2
    }
    if (mid > 0) ratios.push(wide / mid)
  }
  ratios.sort((a, b) => a - b)
  return (
    ratios.length >= 3 &&
    ratios[Math.floor(ratios.length * 0.35)]! < 0.045 &&
    ratios[Math.floor(ratios.length * 0.95)]! > 0.02
  )
}

export function focus(pcm: Int16Array, side: Int16Array, spectrum: Spectrum) {
  const size = 2048,
    hop = size / 4
  const output = new Float32Array(pcm.length)
  const window = spectrum.getHannWindow(size)
  const buffer = () => new Float32Array(size)
  const input = buffer(),
    real = buffer(),
    imag = buffer(),
    re = buffer(),
    im = buffer()
  const power = (x: Float32Array, y: Float32Array, k: number) => x[k]! ** 2 + y[k]! ** 2
  // 对三个相邻频点平滑，避免逐频点硬切在音高附近留下假峰。
  const local = (x: Float32Array, y: Float32Array, k: number) =>
    power(x, y, k) * 2 + power(x, y, (k + size - 1) % size) + power(x, y, (k + 1) % size)
  for (let from = hop - size; from < pcm.length; from += hop) {
    const transform = (source: Int16Array, x: Float32Array, y: Float32Array) => {
      for (let k = 0; k < size; k++) input[k] = ((source[from + k] ?? 0) / 32768) * window[k]!
      spectrum.fft(x, y, input, size)
    }
    transform(pcm, real, imag)
    transform(side, re, im)
    for (let k = 0; k <= size / 2; k++) {
      const center = local(real, imag, k)
      input[k] = center / (center + 18 * local(re, im, k) + 1e-10)
    }
    for (let k = 0; k < size; k++) {
      const gain = input[Math.min(k, size - k)]!
      real[k]! *= gain
      imag[k]! *= gain
    }
    spectrum.ifft(re, im, real, imag, size)
    for (let k = Math.max(0, -from); k < Math.min(size, pcm.length - from); k++)
      output[from + k]! += (re[k]! * window[k]!) / 1.5
  }
  return output
}

export type Direct = {
  swift: Float32Array
  /** 每 5 ms 的中央、侧向和分离后能量。 */
  energy: Float32Array
}

export function directEnergy(pcm: Int16Array, side: Int16Array, lead: Float32Array) {
  const out = new Float32Array(3 * Math.ceil((pcm.length * 200) / 22050))
  let k = 0
  for (let f = 0; f < out.length; f += 3) {
    const end = Math.min(pcm.length, Math.round((f / 3 + 1) * 110.25))
    let a = 0,
      b = 0,
      c = 0
    for (; k < end; k++) {
      a += (pcm[k]! / 32768) ** 2
      b += (side[k]! / 32768) ** 2
      c += lead[k]! ** 2
    }
    out[f] = a
    out[f + 1] = b
    out[f + 2] = c
  }
  return out
}

export function position(track: Direct, start: number, end: number, key: number, threshold = 0.6) {
  let mid = 0,
    side = 0,
    center = 0,
    fit = 0,
    voiced = 0
  const { energy, swift } = track
  for (
    let k = Math.round(start / 5) * 3;
    k < Math.min(energy.length, Math.round(end / 5) * 3);
    k += 3
  ) {
    mid += energy[k]!
    side += energy[k + 1]!
    center += energy[k + 2]!
  }
  for (
    let k = Math.round(start / 16) * 2;
    k < Math.min(swift.length, Math.round(end / 16) * 2);
    k += 2
  ) {
    if (swift[k + 1]! < threshold) continue
    voiced += 16
    if (Math.abs(swift[k]! - key) < 0.7) fit += 16
  }
  const db = (a: number, b: number) => 10 * Math.log10((a + 1e-9) / (b + 1e-9))
  return {
    fit,
    voiced,
    width: db(side, mid),
    loss: db(mid, center),
    level: db(center, (end - start) * 22.05),
  }
}
