import { lowestKey } from '../../../input.ts'
import { periodicMs, residual } from './power.ts'
import type { Evidence } from '../../blend.ts'
import { unit } from '../../channel.ts'
import { localPitch } from '../../pitch/local.ts'
import { intervals, strongest, type Range } from './intervals.ts'

type Input = Pick<Evidence, 'vocal' | 'mix' | 'proposals' | 'scores'>
type Plateau = NonNullable<ReturnType<typeof strongest>>
export type Burst = { key: number; from: number; until: number; strength: number }

// 以两侧各 600 ms 内独立的有声段估计局部发声密度。
// 相邻段过远时，不能用别处的快字解释一个连续滑音的尾部。
function pace(e: Input, a: Range[], index: number) {
  const event = a[index]!
  let hits = 0
  const levels: number[] = []
  for (const dir of [-1, 1]) {
    for (let i = index + dir; i >= 0 && i < a.length; i += dir) {
      const p = a[i]!
      if (Math.abs(p.from - event.from) > 60) break
      if (p.until - p.from < 3) continue
      hits++
      if (p.until - p.from > 20) continue
      let peak = -100,
        known = 0
      for (let j = p.from; j < p.until; j++) {
        const q = e.vocal.points[j]!
        if (q.singing < 0.25 || q.confidence < 0.5) continue
        peak = Math.max(peak, q.level)
        known++
      }
      if (known >= 3) levels.push(peak)
    }
  }
  const gap = event.from - (a[index - 1]?.until ?? -100)
  const next = (a[index + 1]?.from ?? Infinity) - event.until
  const fast = hits >= 3 && Math.min(gap, next) <= 17
  // 远处响亮的长音不应使整句轻声失效。至少三个相邻发声段
  // 支持时才参考本句的典型峰值。最多补偿 9 dB，实际力度不变。
  let reference = e.vocal.reference
  if (fast && levels.length >= 3) {
    levels.sort((x, y) => x - y)
    const local = levels[Math.floor(levels.length / 2)]!
    reference = Math.min(reference, Math.max(reference - 9, local))
  }
  return { fast, gap, rate: unit(hits / 3), reference }
}
function strength(e: Input, a: Range[], index: number, p: Plateau) {
  const { from, until, key } = p
  const span = until - from
  if (span > 14) return 0
  const cadence = pace(e, a, index)
  const v = e.vocal.points,
    k = key - lowestKey
  let held = 0,
    sound = 0,
    voice = 0,
    sung = 0,
    clarity = 0,
    peak = -100
  for (let i = from; i < until; i++) {
    const q = v[i]!
    if (q.best === key && q.pitch[k]! >= 0.5) held++
    if (Math.abs(localPitch(e.vocal.pcm, i, key, true) - key) <= 0.8) sound++
    clarity += q.confidence
    voice += q.singing
    if (q.singing >= 0.25) sung++
    peak = Math.max(peak, q.level)
  }
  // 起声峰本身也可能来自伴奏，至少两帧要有人声活动支持。
  if (sung < 2 || held < 3 || sound < Math.max(3, span * 0.42) || residual(e, p)) return 0
  const r = a[index]!
  let left = peak,
    right = peak,
    change = 0,
    onset = 0,
    attack = 0
  for (let i = Math.max(0, r.from - 7); i <= Math.min(v.length - 1, r.from + 4); i++) {
    const q = v[i]!
    if (i < r.from) left = Math.min(left, q.level)
    onset = Math.max(onset, q.onset)
    if (q.phone === 2 || q.change) change = 1
  }
  for (let i = Math.max(0, r.from - 4); i <= Math.min(v.length - 1, r.from + 5); i++)
    attack = Math.max(attack, v[i]!.attack[k]! / 255)
  for (let i = r.until; i <= Math.min(r.until + 7, v.length - 1); i++)
    right = Math.min(right, v[i]!.level)
  if (!cadence.fast && cadence.gap < 4 && peak - left < 9 && onset < 0.35) return 0
  const reliable = unit(Math.min(sound, held) / 4) * unit(clarity / span / 0.8)
  const source =
    unit((peak - cadence.reference + 20) / 10) *
    unit((Math.max(voice / span, ((2 * voice) / span + onset) / 3) - 0.2) / 0.4)
  const space = unit((peak - left + 1) / 8) * unit((peak - right + 1) / 8)
  const trigger = unit((attack + 0.5 * onset + 0.1 * change - 0.4) / 0.4)
  const score = reliable * source * trigger * unit(p.share / 0.66)
  return unit(score * (0.5 + 0.4 * cadence.rate + 0.4 * space))
}

export function bursts(e: Input, signal?: AbortSignal) {
  const result = Array<Burst | undefined>(e.proposals.length)
  const spans = intervals(e, signal)
  for (const [i, r] of spans.entries()) {
    if (i % 128 === 0) signal?.throwIfAborted()
    if (r.until - r.from < 3 || r.until - r.from > 20) continue
    const p = strongest(e, r)
    if (!p) continue
    const s = strength(e, spans, i, p)
    if (s < 0.25) continue
    const measured = periodicMs(e.vocal.pcm, p, p.key)
    if (measured < 40) continue
    const q = { key: p.key, from: p.from, until: p.until, strength: s }
    // 只向起声前借两格对齐余量，不跨越静音或前一个已确认的声核。
    let first = p.from
    while (
      first > 0 &&
      first > p.from - 2 &&
      !e.vocal.points[first - 1]!.quiet &&
      !result[first - 1]
    )
      first--
    for (let j = first; j < p.until; j++) result[j] = q
  }
  return result
}

// 只支持当前帧已有的同键证据。整个声核额外收益至多相当于四个强发声帧，
// 任何路径经过这段时间都只计算一次，不能凭拆成多个音符重复取得。
export function reinforcement(p: Burst | undefined, i: number, key: number, value: number) {
  if (!p || p.key !== key || i < p.from || i >= p.until || value <= 0) return 0
  return (4 * p.strength * unit(value / 0.3)) / (p.until - p.from)
}
