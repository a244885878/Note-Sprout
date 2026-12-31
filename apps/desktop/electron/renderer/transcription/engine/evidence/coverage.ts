import type { Frames, Recording } from '../input.ts'
import type { Evidence } from './blend.ts'

// 模型没有检出可以是一个真实结论。但任一关键通道全程没有有效观测时
// 只能给出诊断，不能宣告已经过完整双路复核。
function observed(f: Frames) {
  const held = f.polyphony.subarray(0, f.polyphony.length / 2)
  return (
    f.world.some((v) => v > 0) &&
    f.swift.some((v, i) => i % 2 === 1 && v > 0.5 && f.swift[i - 1]! > 0) &&
    f.syllables.some((v, i) => i % 3 === 2 && v > 0.25) &&
    held.some((v) => v > 38)
  )
}

export function comparable(recording: Recording, e: Evidence) {
  if (!observed(recording.mix.frames) || !observed(recording.vocal.frames)) return false
  // 原混音在强主声处长期缺样，不能用首段少量一致的数据替它背书。
  let empty = 0
  for (let i = 0; i < e.vocal.points.length; i++) {
    const vocal = e.vocal.points[i]!,
      mix = e.mix.points[i]!
    empty = mix.quiet && vocal.loud > 0.5 && vocal.singing > 0.4 ? empty + 1 : 0
    if (empty >= 25) return false
  }
  return true
}
