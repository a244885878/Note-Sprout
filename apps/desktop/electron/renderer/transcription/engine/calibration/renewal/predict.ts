import { sampleRate } from '../../input.ts'
import { center } from './phase.ts'

// 预测误差分别比较 20、40、80、160 ms 的相邻窗。对数能量与去幅度后的
// 声谱差分别提供给学习器。窗长只表示观测尺度，不决定是否弹奏。
const windows = [1, 2, 4, 8].map((v) => (v * sampleRate) / 50)
export const errorWidth = windows.length * 4
const order = 22
const lags = order + 1
const radius = windows[windows.length - 1]!
const capacity = 2 * radius + 1

// Levinson 递推求自回归模型的剩余能量。对角加小量，保证静音和纯周期可算。
function predictor() {
  let a = new Float64Array(lags),
    b = new Float64Array(lags)
  return (r: Float64Array) => {
    let e = r[0]! * 1.000001 + 1e-12
    a[0] = 1
    for (let i = 1; i <= order; i++) {
      let sum = 0
      for (let j = 0; j < i; j++) sum += a[j]! * r[i - j]!
      const k = -sum / e
      b[0] = 1
      b[i] = k
      for (let j = 1; j < i; j++) b[j] = a[j]! + k * a[i - j]!
      const tmp = a
      a = b
      b = tmp
      e *= 1 - k * k
    }
    return Math.log(e)
  }
}

export function errorReader(pcm: Int16Array) {
  const history = new Float64Array(capacity * lags)
  const left = new Float64Array(lags),
    right = new Float64Array(lags),
    both = new Float64Array(lags)
  const energy = predictor()
  const index = (sample: number) => (sample % capacity) * lags
  let cursor = 0,
    tick = 0
  function advance(end: number) {
    // 每个样本只进环一次。累计在整数样本域完成，取出两侧后再换算成能量。
    while (cursor < end) {
      const old = index(cursor),
        next = index(cursor + 1),
        sample = cursor - radius
      const x = pcm[Math.min(pcm.length - 1, Math.max(0, sample))]!
      for (let j = 0; j < lags; j++) {
        const y = pcm[Math.min(pcm.length - 1, Math.max(0, sample + j))]!
        history[next + j] = history[old + j]! + x * y
      }
      cursor++
    }
  }
  return (out: Float32Array, at: number) => {
    const t = radius + center(2 * tick++)
    advance(t + radius)
    for (const size of windows) {
      const scale = size * 32768 ** 2
      for (let j = 0; j < lags; j++) {
        left[j] = (history[index(t - j) + j]! - history[index(t - size) + j]!) / scale
        right[j] = (history[index(t + size - j) + j]! - history[index(t) + j]!) / scale
      }
      for (const normalized of [false, true]) {
        const l = normalized ? Math.max(left[0]!, 1e-12) : 1
        const r = normalized ? Math.max(right[0]!, 1e-12) : 1
        for (let j = 0; j < lags; j++) {
          left[j] = left[j]! / l
          right[j] = right[j]! / r
          both[j] = 0.5 * (left[j]! + right[j]!)
        }
        const a = energy(left),
          b = energy(right)
        out[at++] = energy(both) - 0.5 * (a + b)
        out[at++] = b - a
      }
    }
  }
}
