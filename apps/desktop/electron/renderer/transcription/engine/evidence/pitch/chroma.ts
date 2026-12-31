import { unit, type Point } from '../channel.ts'

// 在可靠的连续发声中统计十二个音级。长音的贡献设上限，避免一处拖腔
// 决定整首倾向。没有足够多的稳定片段，或分布过于单一或平均时不给权重。
export function pitchPreference(points: Point[]) {
  const bins = new Float64Array(12)
  let total = 0,
    held = 0,
    last = 0,
    plateaus = 0
  for (const q of points) {
    const key = q.best
    const stable =
      key > 0 &&
      Math.abs(q.fundamental - key) < 0.36 &&
      q.loud > 0.5 &&
      q.support > 0.52 &&
      q.confidence > 0.64 &&
      q.singing > 0.5
    held = stable ? (key === last ? held + 1 : 1) : 0
    if (held >= 5 && held <= 26) {
      bins[key % 12] = bins[key % 12]! + 1
      total++
    }
    if (held === 8) plateaus++
    last = key
  }
  const smooth = total * 0.02 + 1
  const log = bins.map((n) => Math.log((n + smooth) / (total / 12 + smooth)))
  const sorted = bins.sort((a, b) => b - a)
  const coverage = unit(((sorted[3]! + 0.4 * sorted[4]!) * 20) / (total + 1))
  const portion = sorted.subarray(0, 6).reduce((a, b) => a + b, 0) / (total + 1)
  const weight = coverage * unit((portion - 0.5) / 0.32) * unit((plateaus - 14) / 34)
  return { weight, log }
}

// 只为已经得到支持的相邻候选提供有界的相对偏好。稳定的半音经过音、
// 无声处和缺测处不变。该项既不能创建候选也不能把每个音都吸到固定音阶。
export function preference(profile: ReturnType<typeof pitchPreference>, q: Point, key: number) {
  const { weight, log } = profile
  const pitch = q.fundamental
  const distance = Math.abs(pitch - key)
  if (!weight || !q.best || q.quiet || distance >= 1.14 || Math.abs(key - q.best) !== 1) return 0
  const margin = unit((Math.abs(pitch - Math.round(pitch)) - 0.2) / 0.18)
  const affinity = unit((1.14 - distance) / 0.46)
  const delta = Math.max(-1, Math.min(1, 0.58 * (log[key % 12]! - log[q.best % 12]!)))
  return 0.24 * weight * margin * affinity * delta * q.loud * q.confidence
}
