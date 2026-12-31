import { lowestKey } from '../../input.ts'
import type { Lane } from '../channel.ts'
import { localPitch } from './local.ts'

type Cycle = { length: number; cos: Float64Array; sin: Float64Array }
type Oscillation = { center: number; quality: number }

function cycle(size: number): Cycle {
  const phase = (i: number) => (2 * Math.PI * i) / size
  const length = size * 2
  return {
    length,
    cos: Float64Array.from({ length }, (_, i) => Math.cos(phase(i))),
    sin: Float64Array.from({ length }, (_, i) => Math.sin(phase(i))),
  }
}

// 连续发声才建立周期候选。NaN 标志不能越过的字界与停唱。
// 没有找到可靠周期的少量采样记作缺测，不能当作低音。
function sample(v: Lane, signal?: AbortSignal) {
  const out = new Float32Array(v.points.length).fill(NaN)
  for (let i = 0; i < out.length; i++) {
    if (i % 256 === 0) signal?.throwIfAborted()
    const p = v.points[i]!
    if (p.quiet || p.presence < 0.5 || p.singing < 0.48 || p.onset > 0.6 || p.release > 0.65)
      continue
    out[i] = p.best && p.confidence > 0.5 ? localPitch(v.pcm, i, p.best) : 0
  }
  return out
}

// 平顶和平底间匀速换音的曲线也可能很接近正弦。比较相同
// 周期、相位与观测下的梯形波，允许平台占半个周期的 30% 至 80%。
// 正弦残差没有明显更小时，保留逐音判断。
function stepped(
  track: Float32Array,
  at: number,
  length: number,
  center: number,
  c: number,
  s: number,
  energy: number,
  residual: number,
) {
  const phase = Math.atan2(s, c) / (2 * Math.PI)
  const q = new Float64Array(length)
  for (let j = 0; j < length; j++) {
    const d = (2 * j) / length - phase
    q[j] = 1 - 4 * Math.abs(d - Math.round(d))
  }
  for (let percent = 30; percent <= 80; percent += 5) {
    const hold = percent / 100
    let x = 0,
      xx = 0,
      xy = 0,
      n = 0
    for (let j = 0; j < length; j++) {
      const f = track[at + j]!
      if (!f) continue
      const v = Math.max(-1, Math.min(1, q[j]! / (1 - hold)))
      x += v
      xx += v * v
      xy += v * (f - center)
      n++
    }
    const error = energy - (xy * xy) / (xx - (x * x) / n)
    if (error <= 1.2 * residual) return true
  }
  return false
}
// 两个整周期内同时估计中心、幅度和相位。忽略幅度太小的自然
// 漂移，要求解释至少 95% 的实测波动，拒绝交替换音的阶梯形曲线。
function fit(v: Lane, track: Float32Array, at: number, period: Cycle) {
  const base = track[at]!
  if (!base) return
  const { cos, sin, length } = period
  let c = 0,
    s = 0,
    total = 0,
    power = 0,
    n = 0
  for (let j = 0; j < length; j++) {
    const f = track[at + j]!
    if (Number.isNaN(f)) return
    if (!f) continue
    const d = f - base
    if (Math.abs(d) > 2.95) return
    c += d * cos[j]!
    s += d * sin[j]!
    total += d
    power += d * d
    n++
  }
  if (n < length * 0.9) return
  const energy = power - (total * total) / n
  if (energy < 0.1 * n) return
  c *= 2 / n
  s *= 2 / n
  const amplitude = Math.hypot(c, s)
  const center = base + total / n,
    key = Math.round(center)
  if (amplitude < 0.55 || amplitude > 1.35 || Math.abs(center - key) > 0.36) return
  let error = 0,
    conflict = 0,
    heard = 0
  for (let j = 0; j < length; j++) {
    const f = track[at + j]!
    if (!f) continue
    const predicted = center + c * cos[j]! + s * sin[j]!
    error += (predicted - f) ** 2
    const p = v.points[at + j]!
    if (p.pitch[key - lowestKey]! > 0.28 && Math.abs(f - key) < 0.5) heard++
    if (Math.abs(p.fundamental - f) > 0.75) conflict++
  }
  if (error > 0.05 * energy || conflict > 0.22 * n || heard < 0.105 * n) return
  if (stepped(track, at, length, center, c, s, energy, error)) return
  return { center, quality: 1 - error / energy, c, s }
}

function follows(v: Lane, i: number, phase: number, fit: Oscillation & { c: number; s: number }) {
  const p = v.points[i]
  if (!p || !p.best || p.quiet || p.presence < 0.47 || p.confidence < 0.5 || p.singing < 0.27)
    return false
  const expected = fit.center + Math.cos(phase) * fit.c + Math.sin(phase) * fit.s
  const actual = localPitch(v.pcm, i, p.best)
  return actual && Math.abs(actual - expected) < 0.33
}

// 已选中心键不一定等于颤音此刻经过的音高。只有两路实际周期
// 和两路基频真的落在同一位置时，才把较弱一方的强度作为支持。
// 原混音没有主唱或跟到和声时，仍只承认固定键本身的测量。
export function sharedPitch(vocal: Lane, mix: Lane, i: number, key: number) {
  const a = vocal.points[i]!,
    b = mix.points[i]!
  if (
    !a.best ||
    a.best !== b.best ||
    Math.abs(a.best - key) > 2 ||
    a.quiet ||
    b.quiet ||
    Math.min(a.confidence, b.confidence) < 0.55 ||
    Math.abs(a.fundamental - b.fundamental) > 0.38
  )
    return 0
  const u = localPitch(vocal.pcm, i, a.best, true),
    v = localPitch(mix.pcm, i, b.best, true)
  if (
    !u ||
    !v ||
    Math.abs(u - v) > 0.32 ||
    Math.abs(a.fundamental - u) > 0.42 ||
    Math.abs(b.fundamental - v) > 0.42
  )
    return 0
  return Math.min(a.support * a.loud, b.support * b.loud)
}

export function vibrato(v: Lane, signal?: AbortSignal) {
  const track = sample(v, signal)
  const result = Array<Oscillation | undefined>(track.length)
  // 10 ms 一格。只考察约 3 到 8.3 Hz 的反复摆动。
  for (let size = 33; size >= 12; size--) {
    const period = cycle(size)
    for (let at = 0; at + period.length <= track.length; at += 2) {
      if (at % 2048 === 0) signal?.throwIfAborted()
      const model = fit(v, track, at, period)
      if (!model) continue
      const matches = (i: number) => follows(v, i, (2 * Math.PI * (i - at)) / size, model)
      let left = at,
        right = at + period.length
      // 声音的两端也须实测相位吻合，最多各延展 50 ms。
      while (left > at - 5 && matches(left - 1)) {
        if (v.points[left - 1]!.release > 0.65) break
        left--
        if (v.points[left]!.onset > 0.6) break
      }
      while (right < at + period.length + 5 && matches(right)) {
        if (v.points[right]!.onset > 0.6) break
        right++
        if (v.points[right - 1]!.release > 0.65) break
      }
      for (let i = left; i < right; i++) {
        if ((result[i]?.quality ?? 0) < model.quality) result[i] = model
      }
    }
  }
  return result
}
