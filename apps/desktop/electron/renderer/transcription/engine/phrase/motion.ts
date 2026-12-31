import type { Point } from '../evidence/channel.ts'

export type Motion = { from: number; to: number; progress: number }

// 检查整段连续运动。必须有前后两个可独立站稳的端点，途中任何一个
// 稳定平台、明显的发音边界或失去测量的部分都不能靠插值跨过。
export function glides(points: Point[]) {
  const arcs = Array<Motion | undefined>(points.length)
  const valid = (p: Point) =>
    p.confidence > 0.53 && p.presence > 0.5 && p.fundamental > 0 && !p.quiet
  const direction = (i: number) => {
    const a = points[i - 2]!,
      b = points[i + 2]!
    if (!valid(a) || !valid(b)) return 0
    const diff = b.fundamental - a.fundamental
    return Math.abs(diff) > 0.155 && Math.abs(diff) < 1.65 ? Math.sign(diff) : 0
  }
  function anchor(i: number, step: number) {
    const k = points[i]!.best
    if (!k) return 0
    let steady = 0
    for (let j = 0; j < 8; j++) {
      const q = points[i + step * j]!
      if (valid(q) && Math.abs(q.fundamental - k) < 0.44) steady++
    }
    return steady >= 6 ? k : 0
  }
  for (let i = 9; i + 10 < points.length;) {
    const d = direction(i)
    if (!d) {
      i++
      continue
    }
    const begin = i
    while (i + 10 < points.length && direction(i) === d) i++
    if (i - begin < 9 || i - begin > 65) continue
    const from = anchor(begin, -1),
      to = anchor(i, 1)
    if (!from || !to || (to - from) * d < 2) continue
    let broken = false
    for (let j = begin; j < i; j++) {
      const p = points[j]!
      if (
        !valid(p) ||
        p.onset > 0.53 ||
        Math.abs(p.fundamental - points[j - 1]!.fundamental) > 0.78
      ) {
        broken = true
        break
      }
    }
    if (broken) continue
    for (let j = begin; j < i; j++) {
      const progress = (points[j]!.fundamental - from) / (to - from)
      if (progress > 0 && progress < 1) arcs[j] = { from, to, progress }
    }
  }
  return arcs
}
