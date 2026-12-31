import { lowestKey } from '../../input.ts'
import { unit, type Point } from '../channel.ts'
import type { Evidence } from '../blend.ts'
import type { Boundary } from '../boundary.ts'

export type Nucleus = { until: number; strength: number }

// 辅音和滑入可能占去大半个短字，稳定元音只剩几十毫秒。只在这个
// 候选起点附近找它，不能穿过一次闭合借用下一个字的音高。
function vowel(e: Evidence, start: number, k: number) {
  const v = e.vocal.points
  let center = -1,
    best = 0,
    level = -100
  for (let i = start; i <= start + 5 && i + 4 <= v.length; i++) {
    if (v[i]!.quiet) break
    let held = 0,
      voiced = 0,
      confidence = 0,
      mix = 0,
      peak = -100,
      stable = 0
    for (let j = i; j < i + 4; j++) {
      const q = v[j]!
      if (q.quiet) {
        stable = 0
        break
      }
      peak = Math.max(peak, q.level)
      const value = q.pitch[k]!
      if (value > 0.6) stable++
      held += value * q.presence
      confidence += q.confidence
      voiced += q.singing
      mix += e.mix.points[j]!.pitch[k]!
    }
    // 稳定基频、同键与人声必须在主声中成立。混音只补充支持。
    if (stable < 3 || confidence < 2.9 || held < 2.55 || voiced < 0.8) continue
    const support = (held * 0.6 + confidence * 0.1 + voiced * 0.16 + mix * 0.14) / 4
    if (support > best) {
      best = support
      center = i + 2
      level = peak
    }
  }
  if (center > 0) return { center, level, best }
}

function fading(q: Point | undefined, level: number) {
  if (!q || q.quiet) return 1
  return Math.max(unit((level - q.level - 3) / 10), unit((0.68 - q.singing) / 0.6))
}

export function shortVowel(
  e: Evidence,
  start: number,
  key: number,
  edge: Boundary,
): Nucleus | undefined {
  if (edge.onset < 0.28) return
  const k = key - lowestKey
  const core = vowel(e, start, k)
  if (!core) return
  const { center, level, best } = core
  const p = e.vocal.points
  // 同一声核的中间不能再次领取起声收益。向前检查实际同键的
  // 连续帧，向后走完相邻的稳定元音，才允许这个时值参加比较。
  const sustained = (i: number) => {
    const q = p[i]
    return !!q && !q.quiet && q.pitch[k]! > 0.58 && q.presence > 0.56
  }
  if (sustained(start - 1) && sustained(start - 2) && sustained(start - 3)) return
  let until = center + 2
  while (until < start + 14 && sustained(until)) until++
  if (until >= start + 14) return
  let rise = 0,
    fall = 0,
    left = 0,
    right = 0,
    peak = 0,
    before = 1,
    after = 1
  for (let i = Math.max(center - 10, start - 6); i <= center - 2; i++) {
    const q = p[i]
    before = Math.min(before, q && !q.quiet ? q.pitch[k]! : 0)
    left = Math.max(left, fading(q, level))
    if (i >= start - 3) rise = Math.max(rise, q?.onset ?? 0)
    peak = Math.max(peak, (q?.attack[k] ?? 0) / 255)
  }
  for (let i = center + 2; i <= center + 11; i++) {
    const q = p[i]
    after = Math.min(after, q && !q.quiet ? q.pitch[k]! : 0)
    right = Math.max(right, fading(q, level))
    fall = Math.max(fall, q?.release ?? 0)
  }
  // 两侧既要有起收变化，也要看到这一个键离开。持续同音上的
  // 颤动或强弱起伏单凭音节模型的峰值无法取得短音的时长减免。
  const bounded = unit((0.82 - before) / 0.39) * unit((0.82 - after) / 0.39)
  const envelope = unit((left - 0.44) / 0.47) * unit((right - 0.44) / 0.47)
  const head = edge.detached && peak > 0.57 ? 1 : unit((rise - 0.12) / 0.23)
  const entry = unit((rise + 0.67 * peak + 0.5 * left - 0.58) / 0.55)
  const exit = unit((fall + right - 0.66) / 0.39)
  const strength =
    unit((best - 0.54) / 0.23) *
    unit((edge.onset - 0.24) / 0.24) *
    entry *
    exit *
    head *
    bounded *
    envelope
  if (strength < 0.18) return
  return { until, strength }
}
