import type { Onset } from '../pitch/pitch'

// 用近邻与跨拍的起音间隔共同估拍。无规律或音数不足时选适中的起步速度。
export function estimateTempo(notes: Onset[]) {
  if (notes.length < 3) return 100
  let best = 100
  let cost = Infinity
  const count = Math.min(notes.length, 256)
  const distances = [1, 2, 4, 8, 16]
  for (let bpm = 40; bpm <= 200; bpm++) {
    let error = 0
    let weight = 0
    for (const step of distances) {
      for (let i = step; i < count; i++) {
        const slots = ((notes[i]!.start - notes[i - step]!.start) * bpm) / 30
        const nearest = Math.max(1, Math.round(slots))
        const w = 1 / Math.sqrt(step)
        const irregular = step === 1 && nearest > 1 && nearest % 2 !== 0
        error += w * (Math.min(0.4, Math.abs(slots - nearest)) + (irregular ? 0.08 : 0))
        weight += w
      }
    }
    // 同一段旋律可按倍速或半速记谱，偏好容易跟弹的速度。
    const score = error / weight + 0.09 * Math.abs(Math.log2(bpm / 108))
    if (score < cost) {
      best = bpm
      cost = score
    }
  }
  return best
}
