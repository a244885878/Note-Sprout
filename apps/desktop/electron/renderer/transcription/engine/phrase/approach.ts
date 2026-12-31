import { keys, lowestKey } from '../input.ts'
import type { Evidence } from '../evidence/blend.ts'

// 以一次发音连接到后面的稳定元音。滑行部分和定音部分属于同一条
// 候选路径。路径必须走完稳定段才能结算，不能在短音上提前领取收益。
export type Approach = {
  key: number
  origin: number
  landing: number
  until: number
  credit: number
}
const reach = 15
const nucleus = 14
export const maxApproach = reach + nucleus

export function approach(e: Evidence, at: number): Approach | undefined {
  const p = e.vocal.points
  if (at + 6 + nucleus > p.length) return
  let opening = 0,
    leading = 0,
    observed = 0
  for (let j = 0; j < 5; j++) {
    const q = p[at + j]!
    opening = Math.max(opening, q.onset)
    if (q.confidence > 0.52 && q.loud > 0.5) {
      leading += q.fundamental
      observed++
    }
  }
  if (opening < 0.36 || observed < 4) return
  // 连唱中的平滑换键同样会通过斜率检查。只有从弱处重新起声时才允许
  // 滑入，目标键自身若有清晰的独立激发则仍走两次落键路径。
  let before = 0,
    after = -100
  for (let j = Math.max(0, at - 7); j < at; j++) before = Math.min(before, p[j]!.level)
  for (let j = 0; j < 7; j++) after = Math.max(after, p[at + j]!.level)
  if (after - before < 6) return
  leading /= observed
  for (let d = 6; d <= reach && at + d + nucleus <= p.length; d++) {
    const candidate = p[at + d]!
    const key = candidate.best
    const travel = key - leading
    if (!key || candidate.support < 0.56 || Math.abs(travel) < 0.68 || Math.abs(travel) > 2.6)
      continue
    let steady = 0,
      interior = 0,
      credit = 0,
      change = false,
      last = leading,
      plateau = 0
    for (let j = 0; j < d + nucleus; j++) {
      const i = at + j,
        q = p[i]!
      if (
        q.loud < 0.48 ||
        (j >= 6 && (q.onset > 0.44 || q.attack[key - lowestKey]! > 0.76 * 255))
      ) {
        change = true
        break
      }
      if (j >= d) {
        if (q.pitch[key - lowestKey]! > 0.61 && Math.abs(q.fundamental - key) < 0.49) steady++
        continue
      }
      const progress = (q.fundamental - leading) / travel
      if (q.confidence > 0.52) {
        if (progress < -0.64 || progress > 1.25 || Math.abs(q.fundamental - last) > 0.76) {
          change = true
          break
        }
        if (progress > 0.15 && progress < 0.85) interior++
        if (Math.abs(q.fundamental - Math.round(leading)) < 0.27) plateau++
        last = q.fundamental
      }
      if (q.best)
        credit += Math.max(
          0,
          e.scores[i * keys + q.best - lowestKey]! - e.scores[i * keys + key - lowestKey]!,
        )
    }
    if (change) break
    if (steady >= 11 && interior >= 3 && credit > 1 && plateau <= 8) {
      return {
        key,
        origin: Math.round(leading),
        landing: d,
        until: at + d + nucleus,
        credit: credit * 0.68,
      }
    }
  }
  return
}
