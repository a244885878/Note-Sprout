// 连唱两个同音的字时，元音改变不一定有静音或基频中断。只在候选拍点
// 邻近的短窗内比较谐波比例，归一化后单纯的渐强、渐弱不会触发击键。
const window = Float32Array.from({ length: 240 }, (_, i) => 1 - Math.cos((2 * Math.PI * i) / 239))

const hz = (midi: number) => 440 * 2 ** ((midi - 69) / 12)
const harmonics = (f: number, count: number) =>
  Array.from({ length: count }, (_, k) => 2 * Math.cos((2 * Math.PI * (k + 1) * f) / 8000))

function normalized(pcm: Float32Array, i: number, factors: number[]) {
  const start = i * 80 - 120
  const values = factors.map((factor) => {
    let a = 0,
      b = 0
    for (let j = 0; j < window.length; j++) {
      const next = pcm[start + j]! * window[j]! + factor * a - b
      b = a
      a = next
    }
    return Math.max(0, a * a + b * b - factor * a * b) ** 0.325
  })
  const norm = Math.max(1e-8, Math.hypot(...values))
  return values.map((v) => v / norm)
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
