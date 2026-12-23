type Span = { start: number; end: number }

// 没有时间标记时，整段一起选换行点。连唱和拖腔都会改变一字对应的音符数，
// 前面多唱了几个音，不能把后面每一句都等量推迟。只在估计位置附近搜索，
// 每行存这一小段的前驱，避免长歌按字数和总音符数分配二维矩阵。
export function lineTiming(spans: Span[], sizes: number[]) {
  const count = spans.length
  if (!sizes.length || count < sizes.length) return
  if (sizes.length === 1) return [spans[0]!.start]
  const total = sizes.reduce((sum, n) => sum + n, 0)
  if (!total) return
  const duration = new Float64Array(count + 1)
  const breakScore = new Float64Array(count)
  for (const [i, span] of spans.entries()) {
    duration[i + 1] = duration[i]! + span.end - span.start
    const prev = spans[i - 1]
    if (!prev) continue
    const pause = Math.min(0.8, Math.max(0, span.start - prev.end - 0.03))
    breakScore[i] = 8 * pause + 0.4 * Math.min(1, (prev.end - prev.start) / 0.45)
  }
  const average = duration[count]! / count
  const path: { first: number; from: Int32Array }[] = []
  let before = new Float64Array(1)
  let offset = 0,
    used = 0
  const radius = Math.min(36, Math.ceil(count / 4))
  for (const [index, size] of sizes.entries()) {
    const expected = (used * count) / total
    used += size
    const center = Math.round((used * count) / total)
    const room = count - sizes.length + index + 1
    // 当长句之后接很多短行时，搜索区间也要容得下一行至少一个起音。
    const low = Math.max(offset + 1, Math.min(room, center - radius))
    const high = Math.min(room, Math.max(low, center + radius))
    const next = new Float64Array(high - low + 1).fill(Infinity)
    const from = new Int32Array(next.length)
    const target = Math.max(1, size * Math.min(1, count / total))
    const scale = Math.sqrt(target)
    for (let j = 0; j < before.length; j++) {
      const start = offset + j
      const drift = Math.max(0, Math.abs(start - expected) - radius / 4)
      const base = before[j]! - breakScore[start]! + 0.04 * drift ** 1.3
      for (let end = Math.max(low, start + 1); end <= high; end++) {
        // 拖腔允许一字多音。用实际发声时长核查字速，不把换气和间奏计入。
        const extra = end - start - target
        const countCost = (extra < 0 ? 1.96 : 0.15) * extra ** 2 + 0.5 * Math.abs(extra)
        const time = duration[end]! - duration[start]! - average * target
        const cost = base + countCost / scale + 6 * Math.min(0.49, time ** 2 / Math.max(1, size))
        if (cost < next[end - low]!) {
          next[end - low] = cost
          from[end - low] = start
        }
      }
    }
    path.push({ first: low, from })
    before = next
    offset = low
  }
  let cursor = count
  const times = Array<number>(sizes.length)
  for (let i = path.length - 1; i >= 0; i--) {
    const row = path[i]!
    cursor = row.from[cursor - row.first]!
    times[i] = spans[cursor]!.start
  }
  return times
}
