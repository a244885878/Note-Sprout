import type { Onset } from './pitch'

// Basic Pitch 输出的两张钢琴卷帘图。前半张表示持续发声，后半张表示起音。
// 保留采样时间原点，查询时才按琴键取值，不能把最响的伴唱直接当作主音。
const frame = (t: number) => Math.round((t * 22050) / 256)
const keys = 88
export type Span = [number, number]

// 只取同一琴键附近最强的一次起音，保留前面 70 ms 参与比较。
// 返回值与人声包络使用同样的 10 ms 单位。
export function lateAttack(map: Uint8Array, note: Onset) {
  const origin = frame(note.start)
  const offset = map.length / 2
  if (note.midi < 21 || note.midi > 108 || origin < 6 || origin + 14 >= offset / keys) return
  let peak = 0,
    delay = 0
  for (let i = -6; i <= 14; i++) {
    const strength = map[offset + (origin + i) * keys + note.midi - 21]!
    if (strength > peak) {
      peak = strength
      delay = i
    }
  }
  if (peak >= 0.52 * 255 && delay >= 3 && delay <= 11) return (delay * 25600) / 22050
}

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

export function possibleGlide(n: Onset, next: Onset, step: number) {
  const span = next.start - n.start
  // 起止按 10 ms 采样，节拍边缘保留半帧的取整量。
  if (next.start - n.end >= 0.025 || span < 0.075 || span > Math.min(0.205, step + 0.005))
    return false
  const interval = next.midi - n.midi
  const landing = next.end - next.start
  if (interval === 1) return landing >= Math.max(0.2, span * 1.2)
  if (interval === 2) return landing >= Math.max(0.16, span * 0.9)
  // 下行经过音常常是真正的旋律。只复核很短、直接落在长音上的字头。
  return interval === -2 && span <= 0.13 && landing >= Math.max(0.25, span * 2)
}

// 短音跳进长音时，两个声部可能同时开口，也可能是字头先滑过了低音。
export function possibleDisplacement(n: Onset, next: Onset, step: number) {
  const leap = Math.abs(next.midi - n.midi)
  return (
    leap >= 3 &&
    leap <= 8 &&
    next.start - n.end <= 0.045 &&
    n.end - n.start <= Math.min(step + 0.01, 0.225) &&
    next.end - next.start >= 0.19
  )
}

export function linkedSpan(n: Onset, step: number) {
  const duration = n.end - n.start
  return duration >= Math.max(0.31, step * 1.6) && duration <= Math.min(0.95, 5 * step)
}

// 原始起音峰只作候选。略过键首和尾部，不能把同一次起音的余波重算一次。
export function innerAttacks(map: Uint8Array, n: Onset, margin: number, octaves = false) {
  if (octaves && n.midi < 33) return []
  const offset = map.length / 2
  const a = Math.max(3, frame(n.start + margin))
  const b = Math.min(offset / keys - 3, frame(n.end - margin))
  const peaks: number[] = []
  // 上下八度叠唱时，取两者中较弱的起音。两个声部必须同时重新起声。
  const value = (i: number) => {
    const index = offset + i * keys + n.midi - 21
    return octaves ? Math.min(map[index]!, map[index - 12]!) : map[index]!
  }
  const threshold = octaves ? 128 : 158
  for (let i = a; i <= b; i++) {
    const peak = value(i)
    if (peak < threshold || peak < value(i - 1) || peak <= value(i + 1)) continue
    if (peak - Math.max(value(i - 3), value(i + 3)) < 32) continue
    peaks.push(Math.round((i * 25600) / 22050))
  }
  return peaks
}

// 同音、连唱、邻近半音和疑似滑音的短音需要交叉核对。伴奏仅检查器乐段，
// 没有候选的窗口不做推理，尤其不能让漫长的前奏拖慢人声处理。
export function verificationRanges(
  notes: Onset[],
  bpm: number,
  opening: number,
  scale?: (key: number) => number,
) {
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
    const scoop =
      next && (possibleGlide(n, next, step) || (prev && possibleScoop(prev, n, next, step)))
    const displaced = next && possibleDisplacement(n, next, step)
    const sung =
      scale &&
      (linkedSpan(n, step) ||
        (!scale(n.midi) &&
          n.end - n.start <= 0.5 &&
          Math.max(scale(n.midi - 1), scale(n.midi + 1)) >= 0.4))
    if (
      (gap < 0.12 && near(prev)) ||
      (rest < 0.12 && near(next)) ||
      pickup ||
      scoop ||
      displaced ||
      sung ||
      ((gap > 0.1 || rest > 0.1) && n.end - n.start <= step + 0.02)
    ) {
      const span = displaced ? 0.36 : step
      singing.push([
        n.start,
        pickup || scoop || displaced ? Math.min(next.end, next.start + span) : n.end,
      ])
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
