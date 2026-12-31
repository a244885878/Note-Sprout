import type { Evidence } from '../../evidence/blend.ts'
import { wordStart } from './word.ts'
import type { Lane } from '../../evidence/channel.ts'
import { lowestKey } from '../../input.ts'
import { frequency } from './frames.ts'

// 六个连续读数中的二次项。常数和线性漂移的投影为零，平滑弧顶
// 即使一时变慢，也不能凭中间的几个近似音高就算一个独立平台。
const curvature = [5, -1, -4, -4, -1, 5]
const width = curvature.length

function levelKey(vocal: Lane, left: number, target: number) {
  let sum = 0,
    curve = 0,
    low = Infinity,
    high = -Infinity
  for (const [j, coefficient] of curvature.entries()) {
    const y = frequency(vocal, left + j)
    if (!y) return
    sum += y
    curve += coefficient * y
    low = Math.min(low, y)
    high = Math.max(high, y)
  }
  const mean = sum / width,
    source = Math.round(mean)
  const distance = Math.abs(target - mean)
  const margin = Math.max(0.11, Math.min(0.27, 0.22 * distance))
  if (
    distance < 0.66 ||
    Math.abs(source - mean) > 0.35 ||
    high - low > margin ||
    Math.abs(curve) > 0.63 * distance
  )
    return
  let clear = 0
  for (let i = left; i < left + width; i++)
    if (vocal.points[i]!.pitch[source - lowestKey]! > 0.51) clear++
  if (clear >= width - 1) return mean
}

// 时间接近两格的分界时，检查原始 5 ms 读数。连续 70 ms 都在同一个
// 音级附近，才允许多一个测量间隔。短暂停留的弧顶不借用这份余量。
function heldLevel(vocal: Lane, left: number, source: number) {
  for (let j = 2 * left + 1; j <= 2 * left + 15; j++) {
    const pitch = (vocal.world[j] ?? 0) * 0.01
    if (Math.abs(pitch - source) > 0.14) return false
  }
  return true
}

// 平台之间必须迅速移交。弯音回到起始音附近时，落点的轻微颤动
// 可能使进度达不到 86%，已经回到键中心时也要保护另一个音级。
function switched(
  vocal: Lane,
  left: number,
  until: number,
  source: number,
  target: number,
  key: number,
  returning: boolean,
) {
  const distance = target - source
  const lower = 0.14
  const keyEdge = (key - source) / distance - 0.21 / Math.abs(distance)
  const upper = returning ? Math.max(0.72, Math.min(0.86, keyEdge)) : 0.86
  let departure: number | undefined
  let previous: number | undefined
  for (let j = left + width - 2; j <= until + 4; j++) {
    const y = frequency(vocal, j)
    if (!y) break
    const progress = (y - source) / distance
    if (progress < -0.27) break
    if (progress < lower) departure = undefined
    if (previous !== undefined && progress > previous) {
      // 14% 与 86% 往往落在两个读数之间，按实测斜率插值时刻。
      // 直接用相隔几格计时会让平移半帧的同一发音忽长忽短。
      const start = previous
      const crossing = (value: number) => j - 1 + (value - start) / (progress - start)
      if (previous < lower && progress >= lower) departure = crossing(lower)
      if (progress >= upper) {
        if (departure === undefined) return false
        const elapsed = crossing(upper) - departure
        return elapsed <= 5 || (elapsed <= 5.5 && heldLevel(vocal, left, source))
      }
    }
    previous = progress
  }
  return false
}

// 在同一发声内最多回溯 60 ms。只检查候选起点之后的部分会让
// 延后几十毫秒的滑入路径绕过已经站稳的首音。
export function hasStep(e: Evidence, at: number, span: number, key: number, returning: boolean) {
  const { vocal } = e
  const points = vocal.points
  let first = at
  while (first > 0 && first > at - 6) {
    const q = points[first - 1]!
    const now = points[first]!
    // 收声和下一次独立起字分隔两个声核。不能借上一个字的
    // 尾音凑够平台长度，否则新字会被推到滑入结束后。
    const start = wordStart(e, first)
    if (start !== undefined) {
      first = start
      break
    }
    if (
      q.release > 0.56 ||
      q.quiet ||
      q.confidence < 0.5 ||
      q.presence < 0.52 ||
      !q.fundamental ||
      q.level < points[at]!.level - 14 ||
      Math.abs(q.fundamental - now.fundamental) > 0.55
    )
      break
    first--
  }
  const until = at + span
  let center = 0,
    held = 0
  for (let j = until; j < until + 10; j++) {
    const pitch = frequency(vocal, j)
    if (Math.abs(pitch - key) > 0.48) continue
    center += pitch
    held++
  }
  if (held < 6) return false
  center /= held
  for (let left = first; left <= until - width; left++) {
    const source = levelKey(vocal, left, center)
    if (source === undefined || Math.round(source) === key) continue
    if (switched(vocal, left, until, source, center, key, returning)) return true
  }
  return false
}
