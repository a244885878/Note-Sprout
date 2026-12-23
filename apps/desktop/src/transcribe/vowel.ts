// 连唱两个同音的字时，元音改变不一定有静音或基频中断。只在候选拍点
// 邻近的短窗内比较谐波比例，归一化后单纯的渐强、渐弱不会触发击键。
const window = Float32Array.from({ length: 240 }, (_, i) => 1 - Math.cos((2 * Math.PI * i) / 239))

export function vowelBoundary(pcm: Float32Array, midi: number, tick: number) {
  const f = 440 * 2 ** ((midi - 69) / 12)
  const count = Math.min(14, Math.floor(3920 / f))
  if (count < 4 || tick < 12 || tick + 12 >= pcm.length / 80) return
  const factors = Array.from(
    { length: count },
    (_, k) => 2 * Math.cos((2 * Math.PI * (k + 1) * f) / 8000),
  )
  const frames = new Map<number, number[]>()
  function spectrum(i: number) {
    const saved = frames.get(i)
    if (saved) return saved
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
    const result = values.map((v) => v / norm)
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
