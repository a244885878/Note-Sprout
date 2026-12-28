// 所有对照轨使用 48 kHz、左右交错的浮点 PCM。系数来自 ITU-R BS.1770-5 附件 1。
export const rate = 48000
export class ClipError extends Error {}
const hop = rate / 10
const threshold = 10 ** ((-70 + 0.691) / 10)

function average(blocks: number[], floor: number) {
  let count = 0,
    sum = 0
  for (const energy of blocks)
    if (energy > floor) {
      count++
      sum += energy
    }
  return count ? sum / count : 0
}

// 两个二阶滤波器串联，每声道独立。只缓存 100 ms 能量，按 400 ms 窗口累加。
export function loudness(pcm: Float32Array) {
  const steps = new Float64Array(Math.floor(pcm.length / (2 * hop)))
  for (let channel = 0; channel < 2; channel++) {
    let a = 0,
      b = 0,
      c = 0,
      d = 0
    let p = channel
    for (let j = 0; j < steps.length; j++) {
      let sum = 0
      for (let i = 0; i < hop; i++, p += 2) {
        const x = pcm[p]!
        const y = 1.53512485958697 * x + a
        a = -2.69169618940638 * x + 1.69065929318241 * y + b
        b = 1.19839281085285 * x - 0.73248077421585 * y
        const z = y + c
        c = -2 * y + 1.99004745483398 * z + d
        d = y - 0.99007225036621 * z
        sum += z * z
      }
      steps[j]! += sum / (4 * hop)
    }
  }
  const power: number[] = []
  for (let i = 3; i < steps.length; i++)
    power.push(steps[i - 3]! + steps[i - 2]! + steps[i - 1]! + steps[i]!)
  return (
    -0.691 + 10 * Math.log10(average(power, Math.max(threshold, average(power, threshold) / 10)))
  )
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
