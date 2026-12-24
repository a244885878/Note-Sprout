// 连唱两个同音的字时，元音改变不一定有静音或基频中断。只在候选拍点
// 邻近的短窗内比较谐波比例，归一化后单纯的渐强、渐弱不会触发击键。
const window = Float32Array.from({ length: 240 }, (_, i) => 1 - Math.cos((2 * Math.PI * i) / 239))

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
const harmonics = (f: number, count: number) =>
  Array.from({ length: count }, (_, k) => 2 * Math.cos((2 * Math.PI * (k + 1) * f) / 8000))

function powerAt(pcm: Float32Array, i: number, factor: number) {
  const start = i * 80 - 120
  let a = 0,
    b = 0
  for (let j = 0; j < window.length; j++) {
    const next = pcm[start + j]! * window[j]! + factor * a - b
    b = a
    a = next
  }
  return Math.max(0, a * a + b * b - factor * a * b)
}

function normalized(pcm: Float32Array, i: number, factors: number[]) {
  const values = factors.map((factor) => powerAt(pcm, i, factor) ** 0.325)
  const norm = Math.max(1e-8, Math.hypot(...values))
  return values.map((v) => v / norm)
}

// 8 kHz 人声每 250 Hz 合并四个频点，保留字头打开时的宽频变化。
// 连唱时即使基频没断、总音量相近，也能比较相邻元音的起声位置。
const frequencies = Float64Array.from(
  { length: 64 },
  (_, i) => 2 * Math.cos((Math.PI * (i + 0.5)) / 64),
)
function bandsAt(pcm: Float32Array, tick: number) {
  const bands = new Float64Array(16)
  for (let i = 0; i < frequencies.length; i++)
    bands[i >> 2]! += Math.sqrt(powerAt(pcm, tick, frequencies[i]!))
  return bands.map((value) => value ** 0.65)
}

// 用相隔 20 ms 两帧的频带增量，取中点作为起声时间。原位置附近
// 已有相当的起声时不动，越靠近下一个字，对峰值的要求越高。
export function openingDelay(pcm: Float32Array, tick: number) {
  if (tick < 7 || (tick + 12) * 80 > pcm.length) return
  const before = [bandsAt(pcm, tick - 5), bandsAt(pcm, tick - 4)]
  let early = 0,
    peak = 0,
    delay = 0
  for (let i = -4; i <= 9; i++) {
    const next = bandsAt(pcm, tick + i + 1)
    const previous = before[i & 1]!
    before[i & 1] = next
    let flux = 0
    for (let j = 0; j < next.length; j++) flux += Math.max(0, next[j]! - previous[j]!)
    const strength = flux * (1 - 0.045 * Math.max(0, i - 4))
    if (i < 3) early = Math.max(early, strength)
    else if (strength > peak) {
      peak = strength
      delay = i
    }
  }
  if (peak > 1.35 * early) return delay
}

// 滑音时谐波的位置也在移动。按每帧实际基频比较相同的泛音，
// 避免把一个元音内的音高变化误认为换字。
export function glideColor(pcm: Float32Array, at: number, pitch: (tick: number) => number) {
  if (at < 8 || at + 8 >= pcm.length / 80) return 1
  let change = 0
  for (let d = 3; d <= 6; d++) {
    const l = hz(pitch(at - d)),
      r = hz(pitch(at + d))
    const count = Math.min(12, Math.floor(3900 / Math.max(l, r)))
    if (count < 4) return 1
    const left = normalized(pcm, at - d, harmonics(l, count))
    const right = normalized(pcm, at + d, harmonics(r, count))
    const dot = left.reduce((sum, x, i) => sum + x * right[i]!, 0)
    change += Math.sqrt(Math.max(0, 1 - dot))
  }
  return change / 4
}

// 闭口鼻音过渡到元音时，音高和响度可以很稳，起音模型却会在高频
// 打开时再报一次。用二阶差分测高频占比，单纯的渐强不会通过检查。
export function nasalOpening(pcm: Float32Array, start: number, at: number) {
  if (start < 0 || at - start < 15 || (at + 9) * 80 > pcm.length) return
  function band(a: number, b: number) {
    let total = 0,
      high = 0
    for (let i = a * 80; i < b * 80; i++) {
      total += pcm[i]! ** 2
      high += (pcm[i]! - 2 * pcm[i - 1]! + pcm[i - 2]!) ** 2
    }
    return { power: total / ((b - a) * 80), ratio: Math.sqrt(high / Math.max(1e-8, total)) }
  }
  const closed = band(at - 11, at - 2)
  if (closed.power < 0.0001 || closed.ratio > 0.16) return
  const open = band(at + 2, at + 9)
  const change = open.power / closed.power
  if (change < 0.42 || change > 2.4 || open.ratio < Math.max(0.36, 3 * closed.ratio)) return

  // 从这个音的开头就闭口，保留一次触键。前面已有清晰的元音时，
  // 连续发声中的这一次重新开口可以作为换字证据。遇到气口沿用原判定。
  let distinct = false
  for (let i = start + 4; i <= at - 5; i += 2) {
    const part = band(i, i + 3)
    if (part.power < 0.25 * closed.power || part.power > 4 * closed.power) return
    if (part.ratio > 0.17) distinct = true
  }
  return distinct ? 'reopened' : 'initial'
}

export function vowelBoundary(pcm: Float32Array, midi: number, tick: number) {
  const f = hz(midi)
  const count = Math.min(14, Math.floor(3920 / f))
  if (count < 4 || tick < 12 || tick + 12 >= pcm.length / 80) return
  const factors = harmonics(f, count)
  const frames = new Map<number, number[]>()
  function spectrum(i: number) {
    const saved = frames.get(i)
    if (saved) return saved
    const result = normalized(pcm, i, factors)
    frames.set(i, result)
    return result
  }
  function side(i: number) {
    const left = spectrum(i - 2),
      center = spectrum(i),
      right = spectrum(i + 2)
    return center.map((v, k) => v + left[k]! + right[k]!)
  }
  let best = 0,
    at = tick
  for (let i = tick - 4; i <= tick + 4; i += 2) {
    const a = side(i - 4),
      b = side(i + 4)
    const dot = a.reduce((sum, v, j) => sum + v * b[j]!, 0)
    const change = 1 - dot / (Math.hypot(...a) * Math.hypot(...b))
    if (change > best) {
      at = i
      best = change
    }
  }
  return { at, change: Math.sqrt(best) }
}
