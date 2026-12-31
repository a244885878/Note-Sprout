import { unit, type Lane } from '../evidence/channel.ts'

export type Matches = { target: Int32Array; weight: Float32Array }

const radius = 160,
  stride = 40,
  hop = 4

// 用未定谱的声学轮廓检索。先对每 40 ms 的可信主声做倒排索引，再核对
// 约 3.2 秒内的相邻音高、发声和字头。每个位置只取一个不重叠的参照，
// 不按出现次数累加支持度，也不借用另一遍的音符或时间。
export function similarity(e: { vocal: Lane }, signal?: AbortSignal): Matches {
  const points = e.vocal.points,
    n = points.length
  const target = new Int32Array(n).fill(-1),
    weight = new Float32Array(n)
  const key = new Uint8Array(n)
  const times: number[][] = Array.from({ length: 128 }, () => [])
  for (let i = 0; i < n; i++) {
    const q = points[i]!
    if (q.support < 0.54 || q.confidence < 0.48 || q.loud < 0.45 || q.singing < 0.28) continue
    key[i] = q.best
    if (i % hop === 0) times[q.best]!.push(i)
  }
  const counts = new Uint8Array(Math.ceil(n / hop))
  function quality(center: number, other: number) {
    let score = 0,
      observed = 0
    for (let d = -radius; d < radius; d += 2) {
      const i = center + d,
        j = other + d
      const l = key[i],
        r = key[j]
      if (!l && !r) continue
      observed++
      if (!l || !r) continue
      const a = points[i]!,
        b = points[j]!
      const near = l === r ? 1 : Math.abs(l - r) === 1 ? 0.42 : 0
      score +=
        near * (1 - 0.35 * Math.abs(a.onset - b.onset) - 0.15 * Math.abs(a.singing - b.singing))
    }
    return observed ? score / observed : 0
  }
  for (let center = 0; center < n; center += stride) {
    signal?.throwIfAborted()
    const anchors: number[] = []
    let low = 128,
      high = 0
    for (let d = -radius; d < radius; d += 8) {
      const k = key[center + d]
      if (!k) continue
      anchors.push(d)
      low = Math.min(low, k)
      high = Math.max(high, k)
    }
    if (anchors.length < 12 || high - low < 3) continue
    counts.fill(0)
    for (const d of anchors) {
      for (const t of times[key[center + d]!]!) {
        const j = t - d
        if (j >= 0 && j < n && Math.abs(center - j) > radius * 2 + stride) counts[j / hop]!++
      }
    }
    const threshold = Math.ceil(0.52 * anchors.length)
    let best = threshold - 1,
      index = -1
    for (let i = 0; i < counts.length; i++) {
      if (counts[i]! > best) {
        best = counts[i]!
        index = i * hop
      }
    }
    if (index < 0) continue
    let offset = 0,
      confidence = 0
    for (let dt = -hop; dt <= hop; dt++) {
      const s = quality(center, index + dt)
      if (s > confidence) {
        confidence = s
        offset = index + dt - center
      }
    }
    const strength = unit((confidence - 0.53) / 0.35)
    if (!strength) continue
    for (let d = -stride; d <= stride; d++) {
      const i = center + d,
        j = i + offset
      const w = strength * (1 - (0.5 * Math.abs(d)) / stride)
      if (i >= 0 && i < n && j >= 0 && j < n && weight[i]! < w) {
        weight[i] = w
        target[i] = j
      }
    }
  }
  return { target, weight }
}
