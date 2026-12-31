import { rate } from '../model'
// 非等距测试脉冲可区分错位一个拍点、连续外部声音和单个偶然瞬态。
export const probe = { tone: 'hat', midi: 69, velocity: 75, at: 0, duration: 0.06, offset: 0 }
export const pulses = [0.45, 0.98, 1.6, 2.18, 2.85, 3.4].map((t) => Math.round(t * rate))
export const calibrationFrames = 4 * rate
const length = 960
const search = Math.round(0.4 * rate)

export type Estimate = { offsetMs: number; matches: number; spreadMs: number }
export function estimate(input: Float32Array, stereo: Float32Array): Estimate | null {
  if (input.length !== calibrationFrames || stereo.length < 2 * length) return null
  const ref = new Float64Array(length)
  let energy = 0
  for (let j = 0; j < length; j++) {
    const x = (stereo[j * 2]! + stereo[j * 2 + 1]!) / 2
    ref[j] = x
    energy += x * x
  }
  if (!(energy > 1e-8)) return null
  const sums = new Float64Array(input.length + 1)
  let clipped = 0
  for (let i = 0; i < input.length; i++) {
    const x = input[i]!
    if (!Number.isFinite(x)) return null
    if (Math.abs(x) >= 0.995 && ++clipped > 24) return null
    sums[i + 1] = sums[i]! + x * x
  }
  // 每次录入只评估 20 ms 的相关峰。绝对值允许麦克风反相。过弱或回声同样强时不提出建议。
  const hits: number[] = []
  for (const at of pulses) {
    const scores = new Float64Array(search + 1)
    let best = 0
    for (let d = 0; d <= search; d++) {
      const i = at + d
      const power = sums[i + length]! - sums[i]!
      if (power < length * 1e-8) continue
      let dot = 0
      for (let j = 0; j < length; j++) dot += input[i + j]! * ref[j]!
      // 先筛选形状，再比较匹配幅度。直接按归一化结果排名会偏爱离下一声更远的回声。
      if (Math.abs(dot) < 0.24 * Math.sqrt(energy * power)) continue
      scores[d] = Math.abs(dot)
      if (scores[d]! > scores[best]!) best = d
    }
    if (scores[best] === 0) continue
    let unique = true
    for (let d = 0; d <= search; d++)
      if (Math.abs(d - best) > rate * 0.004 && scores[d]! > scores[best]! * 0.84) {
        unique = false
        break
      }
    if (unique) hits.push(best)
  }
  if (hits.length < 5) return null
  const sorted = hits.slice().sort((a, b) => a - b)
  const middle = sorted[Math.floor(sorted.length / 2)]!
  const good = hits.filter((n) => Math.abs(n - middle) <= rate * 0.003)
  if (good.length < 5) return null
  const spreadMs = ((Math.max(...good) - Math.min(...good)) * 1000) / rate
  if (spreadMs > 5) return null
  const delay = good.reduce((a, b) => a + b, 0) / good.length
  return { offsetMs: Math.round((-delay * 1000) / rate) || 0, matches: good.length, spreadMs }
}
