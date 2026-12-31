import { keys, lowestKey } from '../../../input.ts'
import type { Evidence } from '../../blend.ts'

type Frames = Pick<Evidence, 'vocal' | 'scores' | 'proposals'>
export type Range = { from: number; until: number }

function support(e: Frames, i: number) {
  const q = e.vocal.points[i]!
  if (q.quiet || q.confidence < 0.23) return 0
  let best = 0
  for (const key of e.proposals[i]!) best = Math.max(best, e.scores[i * keys + key - lowestKey]!)
  return best
}

// 一个周期不稳的中间帧可留在同一段，两帧连续没有支持或实测静音即分开。
// 区间只提供发声位置。解码仍可以跨过它延续前一个音，也可以完全保持休止。
export function intervals(e: Frames, signal?: AbortSignal) {
  const spans: Range[] = []
  let from = -1,
    until = 0
  for (let i = 0; i < e.proposals.length; i++) {
    if (i % 512 === 0) signal?.throwIfAborted()
    if (support(e, i) > 0.025) {
      if (from < 0) from = i
      until = i + 1
    }
    if (from >= 0 && (i - until >= 1 || e.vocal.points[i]!.quiet || i === e.proposals.length - 1)) {
      spans.push({ from, until })
      from = -1
    }
  }
  return spans
}

// 只比较已有候选。按累计发声收益选有至少三帧正证据的连续部分，
// 辅音处偶然出现的另一个键不能仅凭一个尖峰赢得整个短字。
export function strongest(e: Frames, { from, until }: Range) {
  const choices = new Set<number>()
  let weight = 0
  for (let i = from; i < until; i++) {
    for (const key of e.proposals[i]!) choices.add(key)
    weight += support(e, i)
  }
  let best = 0,
    selected: (Range & { key: number; share: number }) | undefined
  for (const key of choices) {
    for (let start = from; start <= until - 3; start++) {
      if (e.scores[start * keys + key - lowestKey]! <= 0) continue
      let value = 0,
        known = 0
      for (let i = start; i < until; i++) {
        const score = e.scores[i * keys + key - lowestKey]!
        value += score
        if (score <= 0) continue
        if (++known >= 3 && value > best) {
          best = value
          selected = { key, from: start, until: i + 1, share: best / weight }
        }
      }
    }
  }
  return selected
}
