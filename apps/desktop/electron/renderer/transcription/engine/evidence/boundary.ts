import { carriesTone } from '../../analysis/periodicity.ts'
import { lowestKey, tick } from '../input.ts'
import type { Evidence } from './blend.ts'
import { unit, type Point } from './channel.ts'
import { openingEdge } from './attack/closure.ts'

export type Boundary = {
  onset: number
  repeat: number
  detached: boolean
  renewal?: number
}

/** 在每个候选切点两侧取真实上下文。只返回转换证据，不直接拆音。 */
function activity(points: Point[], i: number, k: number) {
  let left = -100,
    right = -100,
    dip = 0
  let word = 0,
    stop = 0,
    change = 0,
    continuous = 0
  let attack = 0,
    previous = 0
  for (let j = Math.max(0, i - 10); j <= Math.min(points.length - 1, i + 9); j++) {
    const q = points[j]!,
      d = j - i
    if (d <= -4) left = Math.max(left, q.level)
    if (d >= 2) right = Math.max(right, q.level)
    if (d >= -5 && d <= 0) dip = Math.min(dip, q.level)
    if (d >= -7 && d <= 1) stop = Math.max(stop, q.release)
    if (d >= -1 && d <= 4) {
      word = Math.max(word, q.onset * (1 - 0.12 * Math.abs(d - 1)))
      if (q.phone === 2) change = 1
      if (q.change) change = Math.max(change, 0.65)
      if (q.phone === 1) continuous = 1
      attack = Math.max(attack, (q.attack[k]! / 255) * (1 - 0.12 * Math.abs(d - 1)))
    }
    if (d >= -8 && d <= -4) previous += q.attack[k]! / (5 * 255)
  }
  const contrast = unit((attack - previous - 0.1) / 0.48)
  const trough = unit((Math.min(left, right) - dip - 4) / 12)
  return {
    word,
    stop,
    change,
    continuous,
    attack,
    contrast,
    trough,
    depth: Math.min(left, right) - dip,
  }
}

export function boundary(e: Evidence, i: number, key: number): Boundary {
  const edge = measure(e, i, key)
  if (e.renewal) edge.renewal = e.renewal(i, edge)
  return edge
}

function measure(e: Evidence, i: number, key: number): Boundary {
  const k = key - lowestKey
  const v = activity(e.vocal.points, i, k)
  const m = activity(e.mix.points, i, k)
  const word = Math.max(v.word, 0.54 * m.word + 0.46 * v.word)
  const struck = v.attack * (0.53 + 0.47 * v.contrast)
  const local = unit(0.47 * struck + 0.38 * word + 0.15 * v.change + 0.12 * v.trough)
  const at = e.matches.target[i]!
  let echo = 0
  if (at >= 0 && local > 0.36) {
    const other = activity(e.vocal.points, at, k)
    echo = e.matches.weight[i]! * other.word * other.attack
  }
  const onset = unit(local + 0.17 * echo)
  const evidence = 0.38 * word + 0.18 * struck + 0.18 * v.change + 0.18 * v.trough + 0.08 * v.stop
  // 同键重起有两种声学来源：换字时频谱和音素同时变化，或闭口后重新激发。
  // 跨过低谷仍能对齐相邻整周期时，只减弱重起证据，不排除正常换音。
  const opening = unit((v.depth - 12) / 9) * v.attack * v.contrast
  let repeat = Math.max(
    evidence + 0.14 * echo - 0.12 * v.continuous * (1 - v.change),
    0.97 * opening,
  )
  if (repeat > 0.48 && carriesTone(e.vocal.pcm, i * tick - 44, i * tick + 16, key, false))
    repeat *= 0.55
  const detached = !!(e.vocal.points[i - 1]?.quiet || e.vocal.points[i - 2]?.quiet)
  // 音节、起音峰与实测的短静音都指向同一位置时，不让 10 ms 的
  // 网格偏移改变同音重起。仅有闭合或仅有模型尖峰仍走普通竞争。
  if (detached && v.change && v.contrast > 0.35 && word > 0.45)
    repeat = Math.max(repeat, 0.68 + 0.32 * onset)
  // 与已有起音证据取较强者，不给同一处换字重复加权。
  const vowel = e.vowels[i]
  if (vowel?.key === key) repeat = Math.max(repeat, vowel.strength)
  const event = e.openings[i]
  if (event) {
    const edge = openingEdge(e.vocal, event, i, k, repeat)
    return { onset: Math.max(onset, edge.onset), repeat: edge.repeat, detached }
  }
  return { onset, repeat, detached }
}
