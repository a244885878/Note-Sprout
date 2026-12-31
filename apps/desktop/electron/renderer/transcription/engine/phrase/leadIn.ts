import type { Evidence } from '../evidence/blend.ts'
import { unit, type Point } from '../evidence/channel.ts'
import { keys, lowestKey } from '../input.ts'

const nucleus = 8

// 以发声概率上升沿为时间原点。起声峰在 20 ms 网格上，容许它
// 稍早于元音出现。仅有能量的吸气、噪声或已经唱稳的音不能起算。
function opening(e: Evidence, at: number) {
  const points = e.vocal.points,
    p = points[at]!
  if (
    p.quiet ||
    p.presence < 0.5 ||
    p.singing < 0.23 ||
    p.singing >= 0.7 ||
    at + 3 + nucleus > points.length
  )
    return 0
  if (points[at + 1]!.singing < 0.7 || points[at + 2]!.singing < 0.68) return 0
  // 起声峰可以落在更早的一帧，但两路的当前证据不能都很弱。
  const attack = 0.65 * p.onset + 0.35 * e.mix.points[at]!.onset
  if (0.4 * p.singing + 0.6 * attack < 0.6) return 0
  let peak = 0,
    weak = 0
  for (let i = at - 8; i <= at + 1; i++) {
    const x = points[i]
    if (i < at && (!x || x.quiet || x.singing < 0.48)) weak++
    if (i >= at - 4) peak = Math.max(peak, x?.onset ?? 0)
  }
  return weak >= 3 && peak >= 0.6 && points[at + 2]!.onset <= peak + 0.05 ? peak : 0
}

function stable(points: Point[], at: number, j: number, key: number) {
  let clear = 0,
    sum = 0,
    vowel = 0
  for (let i = j; i < j + nucleus; i++) {
    const q = points[i]!
    if (q.quiet || q.presence < 0.42 || (i >= at + 6 && q.onset > 0.64)) return false
    const amount = q.pitch[key - lowestKey]!
    if (q.best === key && amount > 0.55 && Math.abs(q.fundamental - key) < 0.58) clear++
    sum += amount
    vowel += q.singing
  }
  return clear >= nucleus - 1 && sum >= nucleus * 0.7 && vowel >= nucleus * 0.64
}

// 辅音尚未形成稳定周期时，容许它有较低的音高得分。已有其他
// 清晰音高的帧仍计入原代价，尤其要保护两路都测到的短音。
function support(e: Evidence, at: number, end: number, key: number) {
  let previous = 0,
    same = 0
  let missing = 0,
    credit = 0,
    held = 0,
    conflict = 0,
    far = 0,
    acquired = false
  for (let i = at; i < end; i++) {
    const p = e.vocal.points[i]!,
      m = e.mix.points[i]!
    const own = e.scores[i * keys + key - lowestKey]!
    const phonetic = p.presence * (0.25 + p.singing * 0.75)
    if (p.confidence < 0.48) missing++
    const other = p.best !== key && p.best
    const rival = other ? p.confidence * p.support * p.singing : 0
    const agreement = other ? m.pitch[p.best - lowestKey]! : 0
    // 分轨基频短时失效时，原混音的稳定周期和两路复音峰
    // 仍可共同标识一个实际音高，不能从后一个元音向前覆盖。
    // 间歇恢复且支持同一个键的基频不能重置计数。
    const independent =
      other &&
      (p.confidence < 0.48 || Math.abs(p.fundamental - other) < 0.46) &&
      m.confidence > 0.55 &&
      Math.abs(m.fundamental - other) < 0.46 &&
      m.best === other &&
      m.support > 0.55 &&
      p.support > 0.39
    same = independent ? (previous === other ? same + 1 : 1) : 0
    if (same >= 3) return
    previous = p.best
    const competing = unit((rival + 0.12 * agreement - 0.38) / 0.27)
    if (p.confidence > 0.58 && Math.abs(p.fundamental - key) > 8) far++
    if (p.pitch[key - lowestKey]! > 0.25 || m.pitch[key - lowestKey]! > 0.4) acquired = true
    conflict += competing
    credit += Math.max(0, -own + 0.05 * phonetic) * (1 - competing)
    held += p.pitch[key - lowestKey]!
  }
  const span = end - at
  if (held / span > 0.52 || conflict / span > 0.57 || far >= 3) return
  if (!acquired && span >= 7 && missing < span * 0.6) return
  return credit
}

// 在起字后的 120 ms 内找第一个稳定声核。首个声核不成立就
// 放弃这次解释，不能越过独立切点去借下一个字的音高。
export function leadIn(e: Evidence, at: number) {
  const points = e.vocal.points
  const word = opening(e, at)
  if (!word) return
  let run = 0,
    previous = 0
  for (let j = at; j <= at + 12 && j + nucleus <= points.length; j++) {
    const p = points[j]!,
      key = p.best,
      span = j - at
    if (p.quiet || p.presence < 0.44 || (span > 3 && (p.onset > 0.64 || p.release > 0.54))) return
    const certain = key && p.confidence > 0.6 && p.support > 0.65 && p.singing > 0.44
    run = certain ? (previous === key ? run + 1 : 1) : 0
    if (run > 5) return
    previous = key
    if (!key || p.support < 0.55 || p.singing < 0.6 || !stable(points, at, j, key)) continue
    if (span < 3) return
    const credit = support(e, at, j, key)
    if (credit === undefined) return
    return { key, span, until: j + nucleus, credit: credit + 0.7 * word }
  }
}
