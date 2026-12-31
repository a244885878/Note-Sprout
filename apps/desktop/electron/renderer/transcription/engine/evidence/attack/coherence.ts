import { lowestKey, sampleRate } from '../../input.ts'
import { unit } from '../channel.ts'
const ms = (n: number) => Math.round((n * sampleRate) / 1000)
function compare(pcm: Int16Array, left: number, right: number, size: number) {
  let a = 0,
    b = 0,
    dot = 0
  for (let j = 0; j < size; j++) {
    const x = pcm[left + j]!,
      y = pcm[right + j]!
    a += x * x
    b += y * y
    dot += x * y
  }
  return dot / Math.max(1, Math.sqrt(a * b))
}

// 在低谷两侧各自估计实际周期。离散自相关峰做抛物线插值，
// 不把键位直接当成实测频率，否则几十音分的偏差就会积累成相位差。
function refine(pcm: Int16Array, near: number, step: number, p: number, size: number) {
  const a = Math.floor(p * 0.946),
    b = Math.ceil(p * 1.058)
  let best = -1,
    lag = 0
  const at = (j: number) => compare(pcm, near, near + j * step, size)
  for (let l = a; l <= b; l++) {
    const s = at(l)
    if (s > best) {
      best = s
      lag = l
    }
  }
  const l = at(lag - 1),
    r = at(lag + 1)
  const slope = 2 * best - l - r
  if (slope > 0) lag += Math.max(-0.5, Math.min(0.5, (0.5 * (r - l)) / slope))
  return { score: best, lag }
}
// 将两侧移开整数个实测周期，再核对波形。不允许重新搜索最佳
// 相位，否则同键重新发声也可能被误判为低谷前的同一次振动。
export function coherence(pcm: Int16Array, sample: number, keyIndex: number) {
  const p = sampleRate / (440 * 2 ** ((keyIndex + lowestKey - 69) / 12))
  const size = Math.round(Math.max(ms(14), p * 1.75))
  const distance = ms(12)
  if (
    p < 16 ||
    p > 350 ||
    sample < distance + size + Math.ceil(2 * p) ||
    sample + distance + size + Math.ceil(2 * p) >= pcm.length
  )
    return 0
  const left = refine(pcm, sample - distance - size, -1, p, size)
  const right = refine(pcm, sample + distance, 1, p, size)
  const mean = (left.lag + right.lag) * 0.5
  const error = Math.abs(left.lag - right.lag) / mean
  const target = distance * 2 + size
  const gap = Math.round(Math.round(target / mean) * mean)
  const a = sample - Math.round((gap + size) / 2)
  const score = compare(pcm, a, a + gap, size)

  const clear = Math.min(left.score, right.score)
  return unit((score - 0.82) / 0.11) * unit((clear - 0.84) / 0.1) * unit((0.03 - error) / 0.02)
}
