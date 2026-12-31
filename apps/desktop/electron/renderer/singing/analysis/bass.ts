import { clamp, envelope, power, reference, transients, type Timed } from './attacks'

// 贝斯的音高来自独立低音分轨。先降到 2 kHz，再用归一化自相关估周期。
// 选择有充分支持的首个峰，避免将一个周期的整数倍当成更低的根音。
function keyAt(pcm: Float32Array, center: number, scores: Float32Array) {
  const start = Math.max(0, center - 150),
    end = Math.min(pcm.length, center + 150)
  if (end - start < 145) return 0
  let best = 0
  for (let lag = 8; lag <= 72; lag++) {
    let energy = 0,
      product = 0
    for (let j = start; j < end - lag; j++) {
      const a = pcm[j]!,
        b = pcm[j + lag]!
      product += a * b
      energy += a * a + b * b
    }
    const r = (2 * product) / Math.max(energy, 1e-9)
    scores[lag] = r
    if (r > best) best = r
  }
  if (best < 0.68) return 0
  for (let lag = 9; lag < 72; lag++) {
    const p = scores[lag - 1]!,
      q = scores[lag]!,
      r = scores[lag + 1]!
    if (q < Math.max(0.66, best - 0.075) || p >= q || r > q) continue
    const fine = lag + (0.5 * (p - r)) / (p - 2 * q + r)
    const key = 69 + 12 * Math.log2(2000 / fine / 440)
    if (Math.abs(key - Math.round(key)) > 0.44) return 0
    return Math.round(key)
  }
  return 0
}

export function bassLine(source: Float32Array): Timed[] {
  const { all } = envelope(source)
  const ref = reference(all),
    gate = Math.max(0.0028, ref * 0.063)
  const pcm = new Float32Array(Math.floor(source.length / 4))
  for (let i = 0; i < pcm.length; i++) {
    const j = i * 4
    pcm[i] = (source[j]! + source[j + 1]! + source[j + 2]! + source[j + 3]!) * 0.25
  }
  const scores = new Float32Array(73)
  const keys = Array.from({ length: Math.ceil(source.length / 200) }, (_, i) => {
    const t = i * 25
    return power(all, t - 20, t + 25) > gate ? keyAt(pcm, t * 2, scores) : 0
  })
  const pulses = transients(all, gate, 80)
  const out: Timed[] = []
  let p = 0
  function append(t: number, to: number, key: number) {
    if (to - t < 85) return
    const intensity = power(all, t, Math.min(t + 200, to))
    if (intensity < gate) return
    const value = Math.round(89 * clamp(intensity / ref, 0.025, 1.1) ** 0.39)
    out.push([t, to - t, key, value])
  }
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    if (!key) continue
    let last = i,
      count = 1
    for (let j = i + 1; j < keys.length && j <= last + 3; j++) {
      if (keys[j] === key) {
        last = j
        count++
      } else if (keys[j] && keys[j] === keys[j + 1]) break
    }
    if (count < 4) continue
    const prev = out.at(-1)
    const end = prev ? prev[0] + prev[1] : 0
    let at = Math.max(end, i * 25 - 10)
    const until = Math.min(Math.floor(source.length / 8), last * 25 + 15)
    while (p < pulses.length && pulses[p]!.at < at - 75) p++
    for (; p < pulses.length && pulses[p]!.at < until - 75; p++) {
      const t = pulses[p]!.at
      if (t - at <= 55) at = Math.max(end, t)
      else if (
        t - at >= 130 &&
        until - t >= 125 &&
        power(all, t - 36, t) < power(all, t, t + 55) * 0.38
      ) {
        append(at, t, key)
        at = t
      }
    }
    if (prev && at - end <= 65 && power(all, end, at) >= gate) prev[1] = at - prev[0]
    append(at, until, key)
    i = last
  }
  return out
}
