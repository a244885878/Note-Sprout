import type { Onset } from './pitch'

// Basic Pitch 输出的两张钢琴卷帘图。前半张表示持续发声，后半张表示起音。
// 保留采样时间原点，查询时才按琴键取值，不能把最响的伴唱直接当作主音。
const frame = (t: number) => Math.round((t * 22050) / 256)
const keys = 88
export type Span = [number, number]

export function possibleCrossing(prev: Onset, n: Onset, next: Onset, step: number) {
  return (
    prev.midi === next.midi &&
    Math.abs(n.midi - prev.midi) >= 3 &&
    n.start - prev.end < 0.03 &&
    next.start - n.end < 0.03 &&
    n.end - n.start <= step
  )
}

export function possibleScoop(prev: Onset, n: Onset, next: Onset, step: number) {
  return (
    n.start - prev.end >= 0.06 &&
    next.start - n.end < 0.025 &&
    next.midi - n.midi === 2 &&
    n.end - n.start <= step &&
    next.end - next.start >= step
  )
}

// 同音、相邻半音和疑似滑音的短音需要交叉核对。伴奏仅检查器乐段，
// 没有候选的窗口不做推理，尤其不能让漫长的前奏拖慢人声处理。
export function verificationRanges(notes: Onset[], bpm: number, opening: number) {
  const singing: Span[] = []
  const instrumental: Span[] = opening ? [[0, opening]] : []
  const step = 30 / bpm
  for (const [i, n] of notes.entries()) {
    const prev = notes[i - 1]
    const next = notes[i + 1]
    const gap = n.start - (prev?.end ?? 0)
    const rest = (next?.start ?? Infinity) - n.end
    const near = (other?: Onset) => !!other && Math.abs(other.midi - n.midi) <= 1
    const pickup =
      next &&
      prev &&
      rest < 0.025 &&
      next.midi > n.midi &&
      (prev.midi > next.midi || prev.midi === n.midi) &&
      n.end - n.start <= step
    if (prev && next && possibleCrossing(prev, n, next, step))
      singing.push([Math.max(prev.start, prev.end - step), Math.min(next.end, next.start + step)])
    const scoop = prev && next && possibleScoop(prev, n, next, step)
    if (
      (gap < 0.12 && near(prev)) ||
      (rest < 0.12 && near(next)) ||
      pickup ||
      scoop ||
      ((gap > 0.1 || rest > 0.1) && n.end - n.start <= step + 0.02)
    ) {
      singing.push([n.start, pickup || scoop ? Math.min(next.end, next.start + step) : n.end])
    }
    if (prev && gap >= step * 8 && n.start > opening) instrumental.push([prev.end, n.start])
  }
  return { singing, instrumental }
}

export function keyEvidence(map: Uint8Array, midi: number, start: number, end: number) {
  const offset = map.length / 2
  const a = Math.max(0, frame(start))
  const b = Math.min(offset / keys, frame(end))
  if (a >= b || midi < 21 || midi > 108) return
  // 一个音可能跨过未复核的窗口。头尾都应有模型输出，但允许键刚
  // 抬起或交替时出现几帧空白，避免把很短的换音间隙误判为缺失。
  const observed = (from: number, to: number) => map.subarray(from * keys, to * keys).some(Boolean)
  if (!observed(a, Math.min(b, a + 4)) || !observed(Math.max(a, b - 4), b)) return
  let sum = 0,
    peak = 0,
    floor = 255,
    onset = 0
  // 网络的起音峰可能在元音前几十毫秒。限制在字头附近，避免归给前一个字。
  const stop = Math.min(b, frame(start + 0.07))
  for (let i = Math.max(0, frame(start - 0.04)); i < b; i++) {
    const at = i * keys + midi - 21
    if (i < stop) onset = Math.max(onset, map[offset + at]!)
    if (i < a) continue
    const value = map[at]!
    sum += value
    peak = Math.max(peak, value)
    floor = Math.min(floor, value)
  }
  if (!peak && !onset) return
  return { onset: onset / 255, peak: peak / 255, floor: floor / 255, mean: sum / ((b - a) * 255) }
}
