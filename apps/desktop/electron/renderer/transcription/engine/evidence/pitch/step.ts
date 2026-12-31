import { periodicity } from '../../../analysis/periodicity.ts'
import { sampleRate, tick } from '../../input.ts'
import type { Evidence } from '../blend.ts'
import { unit } from '../channel.ts'

export type Step = { from: number; to: number; confidence: number }

// 只检验模型已经提出的相邻键。比较几段整周期，再在相关峰的
// 两个邻点间插值，避免高音区取整一个采样就跨过半音判据。
function localPitch(pcm: Int16Array, index: number, key: number) {
  const hz = 440 * 2 ** ((key - 69) / 12)
  const cycles = Math.min(4, Math.max(1, Math.round(0.009 * hz)))
  const period = sampleRate / hz
  const hop = cycles * period
  const span = Math.round(Math.max(0.012 * sampleRate, 1.7 * period))
  const center = Math.round(((index + 0.5) * tick * sampleRate) / 1000)
  const tolerance = 2 ** (1.35 / 12)
  const first = Math.floor(hop / tolerance),
    last = Math.ceil(hop * tolerance)
  const score = (lag: number) => periodicity(pcm, center - Math.round((span + lag) / 2), span, lag)
  let lag = 0,
    best = 0.72
  for (let i = first; i <= last; i++) {
    const r = score(i)
    if (r > best) {
      best = r
      lag = i
    }
  }
  if (!lag || lag === first || lag === last) return 0
  const left = score(lag - 1),
    right = score(lag + 1)
  const d = 2 * best - left - right
  const fraction = d > 1e-7 ? (0.5 * (right - left)) / d : 0
  return key + 12 * Math.log2(hop / (lag + fraction))
}

type Pitch = (i: number) => number

// 在边界两侧各检查最多 60 ms。记录到实际闭口时，过渡处的
// 几帧可能无周期，仍须在同一侧观测到至少三个稳定帧。
function plateau(pitch: Pitch, from: number, direction: 1 | -1, key: number, closed: boolean) {
  let total = 0,
    power = 0,
    count = 0
  for (let j = 1; j <= 6; j++) {
    const f = pitch(from + direction * j)
    if (!f || Math.abs(f - key) > 0.57) {
      if (closed && j <= 3) continue
      break
    }
    total += f
    power += f * f
    count++
  }
  if (count < 3) return
  const center = total / count
  return { center, deviation: Math.sqrt(Math.max(0, power / count - center * center)) }
}

// 持续发声时必须迅速离开前一个平台。用相隔 20 ms 的局部
// 周期确认变化速度，缓慢通过中间音高的滑音、颤音没有这个收益。
function speed(pitch: Pitch, i: number, left: number, right: number, variation: number) {
  let rise = 0,
    inside = 0,
    low = Infinity,
    high = -Infinity
  for (let j = i - 4; j <= i + 3; j++) {
    const f = pitch(j)
    if (!f) continue
    low = Math.min(low, f)
    high = Math.max(high, f)
    const progress = (f - left) / (right - left)
    if (progress > 0.25 && progress < 0.75) inside++
    if (j >= i - 3 && j <= i) {
      const other = pitch(j + 2)
      if (other) rise = Math.max(rise, (other - f) * Math.sign(right - left))
    }
  }
  // 即使只有一个持续元音，偏离键中心的宽颤音也能迅速
  // 跨过键界。换键须在 20 ms 内走完两侧 80 ms 音域的
  // 大半，或在两侧都能站稳到 11 音分以内。
  if (variation > 0.11 && rise < 0.55 * (high - low)) return 0
  return unit((rise - 0.38) / 0.34) * unit((3.5 - inside) / 1.5)
}

export function steps({ vocal, openings }: Evidence, signal?: AbortSignal) {
  const q = vocal.points
  const list = Array<Step | undefined>(q.length)
  const cache = new Float32Array(q.length).fill(NaN)
  const keyAt = (i: number) => {
    const p = q[i]
    if (
      !p ||
      p.quiet ||
      p.presence < 0.54 ||
      p.confidence < 0.55 ||
      Math.abs(p.best - p.fundamental) > 1.2
    )
      return 0
    return p.best
  }
  const pitch = (i: number) => {
    const key = keyAt(i)
    if (!key) return 0
    if (Number.isNaN(cache[i]!)) cache[i] = localPitch(vocal.pcm, i, key)
    return cache[i]!
  }
  for (let i = 4; i + 4 < q.length; i++) {
    if (i % 512 === 0) signal?.throwIfAborted()
    const depth = openings[i]?.depth ?? 0
    const closed = depth >= 13
    if (closed && (depth < (openings[i + 1]?.depth ?? 0) || depth <= (openings[i - 1]?.depth ?? 0)))
      continue
    const from = keyAt(i - (closed ? 4 : 1)),
      to = keyAt(i + (closed ? 2 : 0))
    if (!from || !to || Math.abs(from - to) !== 1 || keyAt(i - 3) !== from || keyAt(i + 2) !== to)
      continue
    const x = plateau(pitch, i - 1, -1, from, closed),
      y = plateau(pitch, i, 1, to, closed)
    if (!x || !y) continue
    const offset = Math.max(Math.abs(x.center - from), Math.abs(y.center - to))
    const travel = Math.abs(y.center - x.center),
      variation = Math.max(x.deviation, y.deviation)
    if (offset > 0.43 || travel < 0.5 || variation > 0.25) continue
    const stable =
      unit((travel - 0.5) / 0.3) * unit((0.25 - variation) / 0.11) * unit((0.45 - offset) / 0.15)
    const confidence =
      stable * (closed ? unit((depth - 6) / 8) : speed(pitch, i, x.center, y.center, variation))
    if (confidence >= 0.6) list[i] = { from, to, confidence }
  }
  // 单侧的峰值可能只是一处抖动。只支持 40 至 230 ms 内成对出现
  // 的往返，真实的停唱不能替另一个起音作证。
  const paired = Array<Step | undefined>(q.length)
  for (let i = 0; i < list.length; i++) {
    const a = list[i]
    if (!a) continue
    for (let j = i + 1; j <= Math.min(i + 23, list.length - 1); j++) {
      const b = list[j]
      if (b) {
        if (j - i >= 4 && a.from === b.to && b.from === a.to) {
          paired[i] = a
          paired[j] = b
        }
        break
      }
      const p = q[j]!
      if (
        (p.quiet || p.presence < 0.5 || Math.abs(p.fundamental - a.to) > 0.59) &&
        (openings[j]?.depth ?? 0) < 6
      )
        break
    }
  }
  return paired
}
