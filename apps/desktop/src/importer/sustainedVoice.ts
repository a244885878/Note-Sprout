import { frames, spread } from './sungFrames'

// 两个声部同时发声时，自相关可能落在两个真实音之间。跟踪前一键的
// 基音和二次谐波。只有它们连续、且中间那一键没有独立起音时才连弹。
const rate = 22050
const width = Math.round(0.082 * rate)
const taper = Float32Array.from(
  { length: width },
  (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (width - 1)),
)

// 以候选频率为基准，测相邻两窗之间的相位推进。相邻半音的谱峰会互相
// 泄漏，单看峰值大小无法判断究竟是哪根弦在持续振动。
function stability(pcm: DataView, start: number, end: number, hz: number) {
  const omega = (2 * Math.PI * hz) / rate
  const cos = Math.cos(omega)
  const sin = Math.sin(omega)
  let last = 0,
    phase = 0,
    amp = 0,
    count = 0,
    stable = 0
  let entryMin = Infinity,
    entryMax = 0
  const envelope: number[] = []
  const stride = hz > 600 ? 6 : 12
  const side = 24 / stride
  for (let t = start - 48; t <= end; t += stride) {
    const from = Math.round((t * rate) / 1000 - width / 2)
    if (from < 0 || 2 * (from + width) > pcm.byteLength) return 0
    let a = 0,
      b = 0
    for (let j = 0; j < width; j++) {
      const next = taper[j]! * pcm.getInt16(2 * (from + j), true) + 2 * cos * a - b
      b = a
      a = next
    }
    const x = a - b * cos,
      y = b * sin
    const value = (4 * Math.hypot(x, y)) / (width * 32768)
    // 分别看长音自己的起伏，持续和声会掩盖短促的停顿。
    if (t >= start - 24 && t <= start + 36) {
      entryMin = Math.min(entryMin, value)
      entryMax = Math.max(entryMax, value)
    }
    // 识别出的交界和实际停声可能相差几帧。前后两个 24 ms
    // 窗口都更响才视为气口，不能把渐弱或自然起伏误判成再次击键。
    if (t <= start + 48) {
      const i = envelope.length
      if (i >= 2 * side && Math.min(envelope[i - 2 * side]!, value) > envelope[i - side]! * 1.2)
        return 0
      envelope.push(value)
    }
    if (t < start - 24) continue
    const angle = Math.atan2(y, x)
    if (count > 0 && Math.min(value, amp) > 0.018) {
      const turn = (from - last) * omega
      const delta = angle - phase - turn
      // 低于约 40 音分，且这一小段没有突然衰减或第二次起音。
      if (
        Math.abs(Math.atan2(Math.sin(delta), Math.cos(delta))) < 0.023 * turn &&
        Math.max(value, amp) < 1.55 * Math.min(value, amp)
      )
        stable++
    }
    last = from
    phase = angle
    amp = value
    count++
  }
  if (entryMax > 1.85 * entryMin) return 0
  return stable / Math.max(1, count - 1)
}

// 短窗里相邻两音不正交。把长音和疑似经过音一起拟合，避免只因
// 长音更响就吞掉另一人唱出的弱音。汉宁窗以中心对称，两基向量
// 的互相关为实数。长音的基频允许偏离十二平均律约三分之一半音。
function absent(samples: Float64Array, weights: Float64Array, main: number, inner: number) {
  const center = (samples.length - 1) / 2
  function projection(hz: number, signal: Float64Array = samples) {
    const w = (2 * Math.PI * hz) / rate
    const cos = Math.cos(w)
    let a = 0,
      b = 0
    for (let j = 0; j < samples.length; j++) {
      const next = signal[j]! + 2 * cos * a - b
      b = a
      a = next
    }
    const t = w * center,
      x = a - b * cos,
      y = b * Math.sin(w)
    return [x * Math.cos(t) + y * Math.sin(t), y * Math.cos(t) - x * Math.sin(t)] as const
  }
  const [cx, cy] = projection(inner)
  let best = -Infinity,
    missing = false
  for (let cents = -36; cents <= 36; cents += 6) {
    const hz = main * 2 ** (cents / 1200)
    const [x, y] = projection(hz)
    const r = projection(inner - hz, weights)[0] / 2
    const det = 1 - r * r
    if (det < 0.15) return false
    const ax = (x - r * cx) / det,
      ay = (y - r * cy) / det
    const bx = cx - r * ax,
      by = cy - r * ay
    const fit = x * ax + y * ay + cx * bx + cy * by
    if (fit > best) {
      best = fit
      missing = bx * bx + by * by < 0.01 * (ax * ax + ay * ay)
    }
  }
  return missing
}

function clearWindow(pcm: DataView, start: number, end: number, base: number, other: number) {
  const from = Math.round((start * rate) / 1000),
    stop = Math.round((end * rate) / 1000)
  const n = stop - from
  if (from < 0 || stop * 2 > pcm.byteLength || n * Math.abs(base - other) < rate) return false
  const x = new Float64Array(n),
    weights = new Float64Array(n)
  for (let j = 0; j < n; j++) {
    const weight = (2 * (1 - Math.cos((2 * Math.PI * j) / (n - 1)))) / (n - 1)
    weights[j] = weight
    x[j] = (pcm.getInt16(2 * (from + j), true) / 32768) * weight
  }
  // 两个音至少拉开一个半频率间隔后，再检查偏高和偏低的邻音。
  // 更短的窗口分不开这些频率，保留较严的中心幅度判断。
  const steps = n * Math.abs(base - other) >= 1.5 * rate ? [0, -30, 30] : [0]
  for (const shift of steps) {
    const hz = other * 2 ** (shift / 1200)
    if (!absent(x, weights, base, hz) || !absent(x, weights, 2 * base, 2 * hz)) return false
  }
  return true
}

function noInnerPitch(pcm: DataView, start: number, end: number, base: number, other: number) {
  if (!clearWindow(pcm, start, end, base, other)) return false
  // 长音的首尾也要单独核对，避免只唱出前半字或后半字时被整窗平均。
  const span = Math.min(120, Math.ceil((2 * (end - start)) / 3))
  return (
    span < 85 ||
    (clearWindow(pcm, start, start + span, base, other) &&
      clearWindow(pcm, end - span, end, base, other))
  )
}

export function sustainedVoice(
  pcm: DataView,
  start: number,
  end: number,
  key: number,
  inner: number,
) {
  const fundamental = 440 * 2 ** ((key - 69) / 12)
  const other = 440 * 2 ** ((inner - 69) / 12)
  // 若交界处已收声，或明显重新咬字，保留独立触键。
  const before = frames(pcm, start - 70, start + 51, key)
  if (spread(before, 'level') > 3.1 || spread(before, 'color') > 5) return false
  return (
    stability(pcm, start, end, fundamental) >= 0.9 &&
    stability(pcm, start, end, fundamental * 2) >= 0.84 &&
    // 没有更远和声的实证时，不把真正相邻的两个声部当成误分。
    [3, 4, 5, 7, 8, 9].some(
      (distance) =>
        stability(pcm, start, end, fundamental * 2 ** ((distance * (inner - key)) / 12)) >= 0.8,
    ) &&
    noInnerPitch(pcm, start, end, fundamental, other)
  )
}
