import { sampleRate, tick } from '../../../input.ts'
import type { Lane } from '../../channel.ts'

const radius = Math.round(0.017 * sampleRate)
const bands = 16
const window = Float64Array.from(
  { length: 2 * radius + 1 },
  (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / radius),
)
type Spectrum = Float64Array | undefined

// 谐波位置跟随实测基频。只计算 5.7 kHz 以下的前 16 个分量，
// 用 Goertzel 递推直接求这些频点的能量。压缩动态范围后，
// 单纯的音量变化不会改变谐波比例。
export function harmonics(lane: Lane) {
  const scratch = new Float64Array(window.length)
  function measure(i: number): Spectrum {
    const p = lane.points[i]
    if (
      !p ||
      p.quiet ||
      p.confidence < 0.55 ||
      p.presence < 0.5 ||
      !p.best ||
      Math.abs(p.fundamental - p.best) > 1.3
    )
      return
    const t = Math.round(((i + 0.5) * sampleRate * tick) / 1000)
    if (t < radius || t + radius >= lane.pcm.length) return
    const hz = 440 * 2 ** ((p.fundamental - 69) / 12)
    const n = Math.min(bands, Math.floor(5700 / hz))
    const result = new Float64Array(n)
    for (let j = 0; j < scratch.length; j++) scratch[j] = lane.pcm[t - radius + j]! * window[j]!
    let sum = 0
    for (let k = 0; k < n; k++) {
      const c = 2 * Math.cos((2 * Math.PI * hz * (k + 1)) / sampleRate)
      let a = 0,
        b = 0
      for (let j = 0; j < scratch.length; j++) {
        const d = scratch[j]! + c * a - b
        b = a
        a = d
      }
      const power = Math.max(0, a * a + b * b - c * a * b) ** 0.72
      sum += power
      result[k] = Math.sqrt(power)
    }
    if (sum < 100) return
    return result
  }

  // 候选位置按时间扫描。只复用前后 7 帧，不按全曲长度保存频谱。
  const cache = Array<{ at: number; data: Spectrum } | undefined>(16)
  return (i: number) => {
    const j = i % cache.length
    if (cache[j]?.at !== i) cache[j] = { at: i, data: measure(i) }
    return cache[j]!.data
  }
}

export function contrast(a: Spectrum, b: Spectrum) {
  if (!a || !b) return 0
  // 频率越过上限时，缺失的谐波没有测量值。只在双方共有
  // 的频带上归一化并比较方向，防止把带宽变化误判为换字。
  let xx = 0,
    xy = 0,
    yy = 0
  for (let k = 0; k < Math.min(a.length, b.length); k++) {
    const x = a[k]!,
      y = b[k]!
    xx += x * x
    xy += x * y
    yy += y * y
  }
  if (xx < 100 || yy < 100) return 0
  return Math.sqrt(Math.max(0, 2 - (2 * xy) / Math.sqrt(xx * yy)))
}
