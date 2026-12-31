import { meter, rate } from '../../../host/meter'
export { rate }
export class ClipError extends Error {}
export function loudness(pcm: Float32Array) {
  const scan = meter(pcm.length / 2)
  scan.append(pcm)
  return scan.finish().level
}

// 保持主奏相对网页对照的响度。两种独奏与两种合奏统一预留相同的采样峰值余量。
// 输入为本次试听私有的工作缓冲，避免同时保留四份混音。
export function match(
  a: Float32Array,
  b: Float32Array,
  backing?: Float32Array,
  silent = '片段中没有足够的琴声，请换一个起点。',
) {
  const reference = loudness(a),
    candidate = loudness(b)
  const trimDb = reference - candidate
  if (!Number.isFinite(trimDb)) throw new ClipError(silent)
  return { reference, candidate, trimDb, ...headroom(a, b, backing, 10 ** (trimDb / 20)) }
}

// 复核音符时只留出共同峰值余量，不分别调整两版电平。
export function headroom(a: Float32Array, b: Float32Array, backing?: Float32Array, trim = 1) {
  if (a.length % 2 || a.length !== b.length || (backing && backing.length !== a.length))
    throw new ClipError('两版音频时长不一致，请重新准备。')
  let peak = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!,
      y = b[i]! * trim,
      z = backing?.[i] ?? 0
    peak = Math.max(peak, Math.abs(x), Math.abs(y), Math.abs(x + z), Math.abs(y + z))
  }
  if (!Number.isFinite(peak)) throw new ClipError('音频数据无效，请更换曲谱。')
  const gain = Math.min(1, 0.94 / peak)
  for (let i = 0; i < a.length; i++) {
    a[i]! *= gain
    b[i]! *= trim * gain
    if (backing) backing[i]! *= gain
  }
  return { gain, peak: Math.min(0.94, peak) }
}

// 与 C++ 核心相同的采样位置和双声道线性插值，固定 65% 对照电平。
export function accompaniment(samples: DataView, start: number, frames: number) {
  const out = new Float32Array(2 * frames)
  const length = samples.byteLength / 4
  for (let i = 0; i < frames; i++) {
    const position = start * 22050 + (i * 22050) / rate
    const before = Math.floor(position)
    if (before >= length) break
    const next = Math.min(before + 1, length - 1)
    for (let c = 0; c < 2; c++) {
      const x = samples.getInt16(before * 4 + 2 * c, true)
      const y = samples.getInt16(next * 4 + 2 * c, true)
      out[2 * i + c] = ((x + (y - x) * (position - before)) * 0.65) / 32768
    }
  }
  return out
}
