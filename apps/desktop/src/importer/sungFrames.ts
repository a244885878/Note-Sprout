// 只测候选交界前后的小片段。人声残差是 22.05 kHz 单声道小端 PCM。
// pitch 用连续 MIDI 音高，level 为 dBFS，color 为二阶差分与原信号的能量比（dB）。
export type Frame = { at: number; pitch: number; level: number; color: number; clarity: number }
export const median = (a: number[]) => a.sort((x, y) => x - y)[a.length >> 1]!
const sample = (ms: number) => Math.round(ms * 22.05)

// 复核一段很短的原声。用归一化的自相关找实际周期，并测独立的高频能量。
// 以已有琴键为中心，只找向下约五个半音、向上约两个半音以内的周期。
function voice(pcm: DataView, at: number, key: number): Frame {
  const from = sample(at) - 441
  const silent = { at, pitch: key, level: -96, color: 0, clarity: 0 }
  if (from < 1 || 2 * (from + 882) > pcm.byteLength) return silent
  const wave = new Float32Array(882)
  let level = 0,
    color = 0,
    a = 0,
    b = 0
  for (let i = 0; i < wave.length; ++i) {
    const s = pcm.getInt16(2 * (i + from), true) / 32768
    wave[i] = s
    level += s * s
    if (i >= 2) color += (s - 2 * a + b) ** 2
    b = a
    a = s
  }
  if (level < 0.0001) return silent
  const period = 22050 / (440 * 2 ** ((key - 69) / 12))
  let lag = 0,
    clarity = 0
  const lo = Math.floor(period * 0.87),
    hi = Math.ceil(period * 1.36)
  function correlation(d: number) {
    let dot = 0,
      power = 0
    for (let i = d; i < wave.length; ++i) {
      const u = wave[i]!,
        v = wave[i - d]!
      dot += u * v
      power += u * u + v * v
    }
    return (2 * dot) / (power || 1)
  }
  for (let d = lo; d <= hi; ++d) {
    const q = correlation(d)
    if (q > clarity) {
      lag = d
      clarity = q
    }
  }
  // 边缘峰可能来自范围外的音。若较高泛音的短周期同样吻合，不能凭它补低音。
  if (lag <= lo || lag >= hi) clarity = 0
  if (clarity >= 0.6) {
    for (const multiple of [2, 3, 5]) {
      if (
        Math.max(correlation(Math.floor(lag / multiple)), correlation(Math.ceil(lag / multiple))) >=
        clarity - 0.085
      )
        clarity = 0
    }
  }
  // 对相邻延迟的相关值作抛物线插值，避免高音区的整数采样周期把陡跳看成滑音。
  let fine = 0
  if (clarity > 0) {
    const a = correlation(lag - 1),
      b = correlation(lag + 1)
    fine = (0.5 * (b - a)) / Math.max(1e-12, 2 * clarity - a - b)
  }
  return {
    at,
    pitch: lag ? key + 12 * Math.log2(period / (lag + fine)) : key,
    clarity,
    level: 10 * Math.log10(level / wave.length),
    color: 10 * Math.log10(Math.max(1e-9, color / level)),
  }
}
export function frames(input: DataView, start: number, end: number, key: number) {
  const values: Frame[] = []
  for (let t = start; t < end; t += 10) values.push(voice(input, t, key))
  return values
}
export const mid = (a: Frame[], field: keyof Frame) => median(a.map((f) => f[field]))
export const spread = (a: Frame[], field: keyof Frame) => {
  const vs = a.map((f) => f[field]).sort((a, b) => a - b)
  return vs[Math.floor(0.85 * vs.length)]! - vs[Math.floor(0.15 * vs.length)]!
}
