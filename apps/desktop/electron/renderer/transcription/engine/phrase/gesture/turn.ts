import { keys, lowestKey } from '../../input.ts'
import type { Evidence } from '../../evidence/blend.ts'
import { frequency, nucleus, reach } from './frames.ts'
import { otherWord } from './word.ts'
import { holdsNeighbor, precededByJump, singleEdge } from './connection.ts'

// 在同一段观测上，枚举两个常音之间的所有切点。两侧至少各四帧。
// 用前缀和求各自绕均值的残差平方和。
function splitError(trace: number[], size: number, center: number) {
  let total = 0,
    power = 0
  for (let j = 0; j < size; j++) {
    const y = trace[j]! - center
    total += y
    power += y * y
  }
  let best = Infinity,
    left = 0
  for (let n = 1; n <= size - 4; n++) {
    left += trace[n - 1]! - center
    if (n < 4) continue
    const right = total - left
    best = Math.min(best, power - (left * left) / n - (right * right) / (size - n))
  }
  return best
}

// 用两条连续斜线解释一次偏离和返回。顶点前后都要有实测运动，
// 并且比拆成两音明显更贴合。额外三帧用于检查确实已经抵达落点。
function turns(trace: number[], span: number, center: number, shift: boolean) {
  let top = 0,
    peak = 0
  for (let j = 1; j < span; j++) {
    const distance = Math.abs(trace[j]! - center)
    if (distance > peak) {
      top = j
      peak = distance
    }
  }
  if (top < 3 || top > span - 4 || peak < 0.9 || peak > 4.6) return false
  const mid = trace[top]!,
    start = trace[0]!,
    rise = mid - start,
    fall = mid - center
  if (rise * fall <= 0 || Math.abs(rise) < (shift ? 0.36 : 0.7) * peak) return false
  let error = 0,
    outward = 0,
    back = 0
  const size = span + 4
  for (let j = 1; j < size; j++) {
    const y = trace[j]!
    const expected =
      j <= top
        ? start + (rise * j) / top
        : j < span
          ? mid - (fall * (j - top)) / (span - top)
          : center
    error += (y - expected) ** 2
    if (j > span) continue
    const delta = (y - trace[j - 1]!) * Math.sign(fall)
    if (Math.abs(delta) > 1.02) return false
    if (j <= top && delta > 0.07) outward++
    if (j > top && delta < -0.07) back++
  }
  return (
    outward >= 2 &&
    back >= 3 &&
    error / size <= (0.12 + 0.12 * peak) ** 2 &&
    error < 0.58 * splitError(trace, size, center)
  )
}

function trajectory(e: Evidence, at: number, connected: boolean) {
  const p = e.vocal.points,
    trace: number[] = []
  let low = 1
  for (let j = 0; j < Math.min(p.length - at, reach + nucleus); j++) {
    const i = at + j,
      q = p[i]!
    const y = frequency(e.vocal, i)
    if (!y) break
    if (j >= 5) {
      low = Math.min(low, q.onset)
      // 不把同一字头的余峰算作新字。再次起声、元音切换、闭合或收声
      // 都截断当前候选，要求稳定落点在截断之前完整出现。
      if (
        q.release > 0.56 ||
        ((j > 8 || !connected) && q.onset > 0.62) ||
        q.onset - low > 0.34 ||
        otherWord(e, i) ||
        e.vowels[i] ||
        (e.openings[i]?.depth ?? 0) > 8
      )
        break
    }
    trace.push(y)
  }
  return trace
}

export function turnIn(e: Evidence, at: number) {
  const p = e.vocal.points
  if (at + 8 + nucleus > p.length || p[at]!.quiet) return
  let outside = Infinity,
    attack = p[at - 1]?.onset ?? 0,
    inside = -100
  for (let j = 1; j <= 3; j++) outside = Math.min(outside, p[at - j]?.level ?? -100)
  for (let j = 0; j < 5; j++) {
    const q = p[at + j]!
    inside = Math.max(inside, q.level)
    attack = Math.max(attack, q.onset)
  }
  const connected = inside - outside < 10
  // 没有能量低谷时，要有新的发音或从前一个稳定音急转进来的证据。
  // 只有没有明显字头且跨音明确时，允许从弯音中途读到第一帧。
  const shift = connected && attack < 0.36 && precededByJump(e, at)
  if (!connected && attack < 0.36) return
  if (connected && !shift && !singleEdge(e, at)) return
  const trace = trajectory(e, at, connected && !shift)
  for (let span = 8; span + nucleus <= trace.length; span++) {
    const key = p[at + span]!.best
    if (!key) continue
    let held = 0,
      center = 0
    for (let j = span; j < span + nucleus; j++) {
      center += trace[j]!
      if (p[at + j]!.pitch[key - lowestKey]! > 0.55 && Math.abs(trace[j]! - key) < 0.5) held++
    }
    center /= nucleus
    if (
      held < 11 ||
      Math.abs(center - key) > 0.38 ||
      Math.abs(trace[span]! - center) > 0.28 ||
      !turns(trace, span, center, shift) ||
      (connected && holdsNeighbor(e, at, span, key))
    )
      continue
    // 只补偿沿途经过其他键时已有得分的一部分，不能凭拟合凭空起音。
    let credit = 0
    for (let j = 0; j < span; j++) {
      const k = p[at + j]!.best,
        base = (at + j) * keys - lowestKey
      if (k) credit += Math.max(0, e.scores[base + k]! - e.scores[base + key]!)
    }
    if (credit > 1)
      return { key, connected, origin: p[at]!.best || key, span, credit: 0.88 * credit }
  }
}
