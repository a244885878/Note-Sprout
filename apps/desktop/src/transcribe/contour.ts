import type { Expression } from '../library/expression'
import type { Onset } from './pitch'

// 同一次分析里保留每个音内部的滑音、颤音和强弱，跳过气声和串入的和声。
// 两侧最多看 20ms，窗口不穿过音符边界，避免提前滑到下一个音。
export function contour(
  note: Onset,
  pitch: Float32Array,
  levels: Float32Array,
  rms: number,
): Expression {
  const start = Math.round(note.start * 100)
  const end = Math.round(note.end * 100)
  const cents: number[] = [],
    gain: number[] = []
  for (let i = start; i < end; i += 2) {
    let energy = 0,
      total = 0,
      weight = 0,
      offset = 0
    for (let j = Math.max(start, i - 2); j < Math.min(end, i + 3); j++) {
      const k = 3 - Math.abs(j - i)
      energy += levels[j]! ** 2 * k
      total += k
      const delta = pitch[j]! - note.midi
      if (Math.abs(delta) > 1.25) continue
      offset += delta * k
      weight += k
    }
    const target = weight ? Math.max(-90, Math.min(90, (100 * offset) / weight)) : 0
    const previous = cents.at(-1) ?? target
    cents.push(Math.round(previous + 0.74 * (target - previous)))
    const relative = Math.sqrt(energy / total) / Math.max(0.001, rms)
    gain.push(Math.round(100 * Math.min(1.2, 0.55 + 0.45 * relative)) / 100)
  }
  return { step: 0.02, cents, levels: gain }
}
