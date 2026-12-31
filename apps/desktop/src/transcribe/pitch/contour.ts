import type { Expression } from '../../library/score/expression'
import type { Onset } from './pitch'

// 缺少可靠基频的气口只插值音高；响度独立跟随人声包络，保留换气和再起音。
export function contour(
  note: Onset,
  pitch: Float32Array,
  levels: Float32Array,
  rms: number,
  pcm: Float32Array,
): Expression {
  const start = Math.round(note.start * 100)
  const end = Math.round(note.end * 100)
  const cents: number[] = [],
    gain: number[] = []
  const brightness: number[] = []
  let previous = -1
  for (let i = start; i < end; i++) {
    const delta = pitch[i]! - note.midi
    if (Math.abs(delta) <= 3.5) {
      const next = Math.round(delta * 100)
      const from = cents.at(-1) ?? next
      for (let j = start + cents.length; j < i; j++)
        cents.push(Math.round(from + ((next - from) * (j - previous)) / (i - previous)))
      cents.push(next)
      previous = i
    }
    let energy = 0,
      weight = 0
    for (let j = Math.max(start, i - 2); j < Math.min(end, i + 3); j++) {
      const k = 3 - Math.abs(j - i)
      // 只有辅音或换气声时降低气柱能量，保留同音连唱的字头。
      energy += levels[j]! ** 2 * k * (pitch[j] ? 1 : 0.065)
      weight += k
    }
    // 一阶差分能量刻画高频比例。原唱在字头打开、元音收拢时让簧片的亮度跟着变。
    let power = 0,
      slope = 0
    for (let j = Math.max(1, (i - 1) * 80); j < Math.min(pcm.length, (i + 2) * 80); j++) {
      power += pcm[j]! ** 2
      slope += (pcm[j]! - pcm[j - 1]!) ** 2
    }
    const tilt = Math.sqrt(slope / Math.max(0.0001, power))
    brightness.push(Math.round(100 * Math.min(1, Math.max(0, (tilt - 0.24) / 0.74))))
    const relative = Math.sqrt(energy / weight) / Math.max(0.001, rms)
    gain.push(Math.round(100 * Math.min(1.2, 0.08 + 0.94 * relative ** 1.15)) / 100)
  }
  while (cents.length < end - start) cents.push(cents.at(-1) ?? 0)
  const smooth = cents.map((n, i) => {
    const value = ((cents[i - 1] ?? n) + 2 * n + (cents[i + 1] ?? n)) / 4
    // 辅音和漏进来的伴唱易产生一两帧的跳音。只有邻帧也支持的大滑音才完整保留。
    const side = Math.sign(value)
    if (Math.abs(value) < 70 || (pitch[start + i] && gain[i]! > 0.55 && Math.abs(value) <= 145))
      return Math.round(value)
    let support = 0
    for (let j = Math.max(0, i - 4); j <= Math.min(cents.length - 1, i + 4); j++)
      if (cents[j]! * side > Math.abs(value) * 0.65 && pitch[start + j]) support++
    return Math.round(value * Math.min(1, 0.24 + 0.15 * support))
  })
  return { step: 0.01, cents: smooth, levels: gain, brightness }
}
