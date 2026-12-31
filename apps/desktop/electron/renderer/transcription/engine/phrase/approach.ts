import { keys, lowestKey } from '../input.ts'
import type { Evidence } from '../evidence/blend.ts'
import { reach, nucleus } from './gesture/frames.ts'
import { turnIn } from './gesture/turn.ts'
import { hasStep } from './gesture/plateau.ts'

// 同一个模型正向看字头、反向看收尾。候选必须包含足够长的稳定元音，
// 不能刚遇到一个短暂的音高峰就领取整段滑行的收益。
export const maxApproach = reach + nucleus

function contour(e: Evidence, at: number, step: 1 | -1) {
  const p = e.vocal.points
  const head = step === 1
  const size = head ? p.length - at : at + 1
  if (size < 6 + nucleus || p[at]!.quiet) return
  const point = (d: number) => p[at + step * d]!
  let outside = 0,
    dark = 0
  for (let j = 1; j <= 8; j++) {
    const q = p[at - step * j]
    outside = Math.min(outside, q?.level ?? -100)
    if (!q || q.quiet || q.level < e.vocal.reference - 25) dark++
  }
  // 真正离开发声区时允许更长的弯音。连唱中的尾音优先由常规换键解释。
  const isolated = dark >= 3
  if (!head && !isolated) return
  // 音节检测以 20 ms 为一格，收声峰可以落在最后一格清晰基频的紧邻外侧。
  let edge = (head ? p[at - 1]?.onset : p[at + 1]?.release) ?? 0,
    leading = 0,
    count = 0,
    inside = -100
  for (let j = 0; j < 6; j++) {
    const q = point(j)
    inside = Math.max(inside, q.level)
    edge = Math.max(edge, head ? q.onset : q.release)
    if (j < (isolated ? 4 : 5) && q.confidence > 0.52 && q.presence > 0.5) {
      leading += q.fundamental
      count++
    }
  }
  if (inside - outside < 6 || edge < (head ? 0.36 : 0.34) || count < (isolated ? 3 : 4)) return
  leading /= count
  const limit = isolated ? reach : 15
  for (let d = 6; d <= limit && d + nucleus <= size; d++) {
    const anchor = point(d)
    const key = anchor.best,
      distance = key - leading
    if (
      !key ||
      anchor.support < 0.56 ||
      Math.abs(distance) < 0.68 ||
      Math.abs(distance) > (isolated ? 3.45 : 2.6)
    )
      continue
    let steady = 0,
      interior = 0,
      plateau = 0,
      observed = 0
    let credit = 0,
      emission = 0,
      last = leading,
      reverse = 0
    let broken = false
    for (let j = 0; j < d + nucleus; j++) {
      const i = at + step * j,
        q = p[i]!
      const pulse = head ? q.onset : q.release
      const strike = head ? q.attack[key - lowestKey]! / 255 : 0
      // 快速经过一个键时，复音模型可能单独给出起音峰。有换字、明确
      // 的收声或另一个稳定平台时，仍保留普通音符路径。
      if (
        q.quiet ||
        q.presence < 0.45 ||
        // 字头可能先于滑出几帧，也可能很靠近收声。两端都不能漏查。
        (!head && j <= d + 5 && q.onset > 0.6) ||
        (j >= 6 &&
          (pulse > (isolated ? 0.5 : 0.44) ||
            strike > (isolated ? 0.94 : 0.76) ||
            (head && j < d && q.release > 0.6)))
      ) {
        broken = true
        break
      }
      if (j >= d) {
        if (q.pitch[key - lowestKey]! > 0.61 && Math.abs(q.fundamental - key) < 0.49) steady++
        continue
      }
      if (q.confidence > 0.52) {
        const progress = (q.fundamental - leading) / distance
        if (
          progress < -0.6 ||
          progress > 1.25 ||
          Math.abs(q.fundamental - last) > (isolated ? 0.89 : 0.76)
        ) {
          broken = true
          break
        }
        if (progress > 0.13 && progress < 0.87) interior++
        if (Math.abs(q.fundamental - leading) < 0.28) plateau++
        reverse += Math.max(0, (last - q.fundamental) * Math.sign(distance))
        last = q.fundamental
        observed++
      }
      const own = e.scores[i * keys + key - lowestKey]!
      if (q.best) credit += Math.max(0, e.scores[i * keys + q.best - lowestKey]! - own)
      emission += own
    }
    // 经过键不一定是落点。相对这个键越过目标时，仍要比较更远的稳定键。
    if (broken) continue
    if (
      steady >= 11 &&
      observed >= d - 2 &&
      interior >= 3 &&
      plateau <= 7 &&
      reverse <= 0.68 &&
      credit > 1
    )
      return {
        connected: false,
        key,
        origin: Math.round(leading),
        span: d,
        credit: credit * (isolated ? 0.77 : 0.68),
        emission,
      }
  }
  return
}

export function approach(e: Evidence, at: number) {
  const slide = contour(e, at, 1)
  const arc = slide ?? turnIn(e, at)
  if (!arc || hasStep(e, at, arc.span, arc.key, !slide)) return
  const { key, origin, span, credit } = arc
  return {
    key,
    origin,
    landing: span,
    until: at + span + nucleus,
    credit,
    connected: arc.connected,
  }
}

export function release(e: Evidence, at: number) {
  const arc = contour(e, at, -1)
  if (!arc) return
  const { key, span, credit, emission } = arc
  return { key, span, anchor: at + 1 - span - nucleus, value: emission + credit }
}
