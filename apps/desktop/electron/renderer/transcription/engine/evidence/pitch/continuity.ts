import { lowestKey, sampleRate, tick } from '../../input.ts'
import type { Lane } from '../channel.ts'

// 固定在两端的候选键上测量，不能随着中间跳开的最强声部改变频率。
const radius = Math.round(0.03 * sampleRate)
const window = Float64Array.from(
  { length: 2 * radius + 1 },
  (_, i) => 0.5 - 0.5 * Math.cos((Math.PI * i) / radius),
)
type Partial = { drift: number[]; share: number }

function partial(v: Lane, left: number, right: number, hz: number, h: number): Partial | undefined {
  const w = (2 * Math.PI * hz * h) / sampleRate
  const cos = Math.cos(w),
    sin = Math.sin(w)
  const drift = [0]
  let previous = 0,
    angle = 0,
    min = Infinity,
    max = 0,
    share = Infinity
  for (let j = left - 5; j < right + 5; j++) {
    const time = Math.round(((j + 0.5) * tick * sampleRate) / 1000)
    if (time < radius || time + radius >= v.pcm.length) return
    let a = 0,
      b = 0,
      power = 0
    for (let n = 0; n < window.length; n++) {
      const y = v.pcm[time - radius + n]!
      const d = window[n]! * y + 2 * cos * a - b
      b = a
      a = d
      power += window[n]! * y * y
    }
    const x = a - b * cos,
      y = b * sin
    const energy = x * x + y * y
    min = Math.min(min, energy)
    max = Math.max(max, energy)
    // 每个分量在各帧都要保有足够能量，电平波动不能超过约 3 dB。
    // 换音后仍有微弱伴奏留在原键，不足以认定主声保持。
    share = Math.min(share, (2 * energy) / Math.max(1, radius * power))
    if (share < 0.008 || min < max * 0.5) return
    const phase = Math.atan2(y, x)
    if (previous) {
      const distance = (time - previous) * w
      const delta = phase - angle - distance
      const residual = Math.atan2(Math.sin(delta), Math.cos(delta))
      if (Math.abs(residual) > 0.14 + 0.024 * distance) return
      drift.push(drift[drift.length - 1]! + residual / h)
    }
    previous = time
    angle = phase
  }
  return { drift, share }
}

// 频率偏移使各谐波的相位按相应倍数变化。去掉倍数后两个分量的
// 相对相位应持续稳定。只出现相同频率或同样响度不算同一声部。
function coherent(a: Partial, b: Partial) {
  if (a.share + b.share < 0.11) return false
  let low = 0,
    high = 0
  for (let j = 1; j < a.drift.length; j++) {
    const d = a.drift[j]! - b.drift[j]!
    low = Math.min(low, d)
    high = Math.max(high, d)
  }
  return high - low < 0.48
}

function shared(v: Lane, raw: Lane, left: number, right: number, key: number) {
  const hz = 440 * 2 ** ((key - 69) / 12)
  // 每窗至少四个基频周期，高音区至少能测到前两项。
  if (hz * 2 * radius < 4 * sampleRate || hz > 1200) return false
  const low: { voice: Partial; source: Partial }[] = []
  for (let h = 1; h <= 7 && (h <= 2 || h * hz < 1550); h++) {
    if (h > 2 && !low.length) break
    const voice = partial(v, left, right, hz, h)
    if (!voice) continue
    const source = partial(raw, left, right, hz, h)
    if (!source) continue
    for (const p of low) if (coherent(p.voice, voice) && coherent(p.source, source)) return true
    if (h <= 2) low.push({ voice, source })
  }
  return false
}

const side = 8
function anchored(v: Lane, raw: Lane, key: number, at: number) {
  let evidence = 0
  for (let t = at; t < at + side; t++) {
    const a = v.points[t]!,
      m = raw.points[t]!
    if (a.best !== key || a.singing < 0.45 || a.quiet || a.support < 0.38 || m.quiet) return false
    evidence += m.pitch[key - lowestKey]!
  }
  return evidence >= side * 0.45
}

// 只给短暂遮挡两侧均已唱稳的键增加保持证据，不能跨过休止、
// 明确的发音边界或两路相互矛盾的观测。相邻或嵌套的冲突都放弃。
export function continuity(v: Lane, raw: Lane, signal?: AbortSignal) {
  const q = v.points
  const result = new Uint8Array(q.length)
  let lastStart = -1,
    lastEnd = -1
  for (let i = side; i < q.length - side; i++) {
    if (i % 128 === 0) signal?.throwIfAborted()
    const key = q[i - 1]!.best
    if (!key || key === q[i]!.best || !anchored(v, raw, key, i - side)) continue
    let j = i,
      dist = 0
    while (j < i + 48 && j <= q.length - side && q[j]!.best !== key) {
      const p = q[j]!
      if (
        p.quiet ||
        raw.points[j]!.quiet ||
        p.presence < 0.45 ||
        p.singing < 0.32 ||
        p.onset > 0.62 ||
        p.release > 0.62
      )
        break
      dist = Math.max(dist, Math.abs(p.best - key))
      j++
    }
    if (
      j - i < 6 ||
      j - i >= 48 ||
      j > q.length - side ||
      dist < 2 ||
      dist > 12 ||
      !anchored(v, raw, key, j)
    )
      continue
    if (q[i - 1]!.release > 0.62 || q[j]!.onset > 0.62 || !shared(v, raw, i, j, key)) continue
    if (i <= lastEnd) {
      result.fill(0, lastStart, lastEnd)
      lastEnd = Math.max(j, lastEnd)
    } else {
      result.fill(key, i, j)
      lastStart = i
      lastEnd = j
    }
  }
  return result
}
