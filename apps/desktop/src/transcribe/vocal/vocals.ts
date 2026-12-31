import { articulate } from './articulation'
import { leadPitch, attachStarts } from './lead'
import { analysisRate, pitchAt, type Onset } from '../pitch/pitch'

const hop = analysisRate / 100
const low = 36,
  high = 88
const count = high - low + 1

// 一段连唱内同时考虑前后音高。给换音设置代价，防止颤音跨过半音边界时反复敲键。
// 低置信度的倍频、半频也能被前后持续的音纠正。每帧只保存各候选的前驱。
function segment(
  pitch: Float32Array,
  first: number,
  end: number,
  notes: Onset[],
  modeled: boolean,
) {
  const length = end - first
  if (length < 5) return
  const via = new Uint8Array(length * count)
  let cost = new Float64Array(count)
  let updated = new Float64Array(count)
  let best = 0
  for (let t = 0; t < length; t++) {
    const value = pitch[first + t]!
    const change = cost[best]! + 8
    let next = 0
    for (let k = 0; k < count; k++) {
      const distance = Math.abs(k + low - value)
      const loss = Math.min(3, distance ** 2, 0.85 + (distance - 12) ** 2)
      // 人声模型已经滤除逐帧抖动。相邻的半音、全音需要的稳定时间稍短，
      // 不能为找回快速经过音而一并放宽八度和伴唱声部的跳进。
      let from = cost[k]! <= change ? k : best
      let prior = Math.min(cost[k]!, change)
      if (modeled && prior >= 6) {
        for (let j = Math.max(0, k - 2); j <= Math.min(count - 1, k + 2); j++) {
          const alternate = cost[j]! + 5 + Math.abs(k - j)
          if (alternate < prior) {
            from = j
            prior = alternate
          }
        }
      }
      via[t * count + k] = from
      updated[k] = prior + (value ? loss : 0)
      if (updated[k]! < updated[next]!) next = k
    }
    best = next
    const previous = cost
    cost = updated
    updated = previous
  }
  const keys = new Uint8Array(length)
  for (let t = length - 1; t >= 0; t--) {
    keys[t] = best + low
    best = via[t * count + best]!
  }
  let start = 0
  for (let t = 1; t <= length; t++) {
    if (keys[t] === keys[start]) continue
    if (t - start >= 5)
      notes.push({ start: (first + start) / 100, end: (first + t) / 100, midi: keys[start]! })
    start = t
  }
}

// 共同周期可能低于两个声部，强二次谐波也可能让音高翻倍。用局部频谱核查这两种情况。
function fundamental(pcm: Float32Array, center: number, midi: number, register: number) {
  if (center < 240 || center + 240 > pcm.length) return midi
  const lowOutlier = midi < register - 8
  // 当附近声部也被共同周期拉低时，仅在 E5 以内尝试向上还原。
  const ceiling = lowOutlier ? Math.min(high, register + 10) : 76
  const w = (2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / analysisRate
  function amplitude(multiple: number) {
    if (w * multiple >= Math.PI) return 0
    const c = 2 * Math.cos(w * multiple)
    let a = 0,
      b = 0
    for (let i = 0; i < 480; i++) {
      const current = pcm[center - 240 + i]! * hann[i]! + c * a - b
      b = a
      a = current
    }
    return Math.sqrt(a * a + b * b - c * a * b)
  }
  // 高出附近声部时，低八度的基频与三次谐波都在才回落，保留真正的八度跳进。
  if (midi > register + 8 && midi - 12 >= low) {
    const peak = amplitude(1)
    return amplitude(0.5) > peak * 0.16 && amplitude(1.5) > peak * 0.08 ? midi - 12 : midi
  }
  if (midi + 12 > ceiling) return midi
  const base = amplitude(1)
  const threshold = lowOutlier ? 0.24 : 0.09
  // 各倍频的幅值都不会超过加窗信号的绝对值之和。基频足够明确时跳过后续计算。
  let bound = 0
  for (let i = 0; i < 480; i++) bound += Math.abs(pcm[center - 240 + i]!) * hann[i]!
  if (base > threshold * bound) return midi
  const power = Array.from({ length: 12 }, (_, i) => (i ? amplitude(i + 1) : base))
  const peak = Math.max(...power)
  // 基频弱，但二、三次谐波与五次或七次谐波同时存在，仍支持原来的低音。
  const series = Math.min(power[1]!, power[2]!, Math.max(power[4]!, power[6]!))
  if (Math.max(base, series) > threshold * peak) return midi
  let factor = 1,
    best = base * 4
  for (let n = 2; n <= 6; n++) {
    if (midi + 12 * Math.log2(n) > ceiling) break
    const strength = power[n - 1]! + power[n * 2 - 1]! * 0.6 + (power[n * 3 - 1] ?? 0) * 0.3
    if (strength > best && power[n - 1]! > base * 2) {
      factor = n
      best = strength
    }
  }
  // 持续和声可能连附近的中位数一起拉低。此时仅在新基频有足够强的二次谐波时上移。
  if (!lowOutlier && power[2 * factor - 1]! < peak * 0.4) return midi
  return midi + 12 * Math.log2(factor)
}
const hann = Float32Array.from({ length: 480 }, (_, i) => 1 - Math.cos((2 * Math.PI * i) / 480))

export function vocalNotes(pcm: Float32Array) {
  return vocalLine(pcm).notes
}

export function vocalLine(pcm: Float32Array, detected?: Float32Array) {
  const notes: Onset[] = []
  const levels = new Float32Array(Math.floor(pcm.length / hop))
  let peak = 0
  for (let i = 0; i < levels.length; i++) {
    let sum = 0
    for (let j = i * hop; j < (i + 1) * hop; j++) sum += pcm[j]! ** 2
    levels[i] = Math.sqrt(sum / hop)
    peak = Math.max(peak, levels[i]!)
  }
  const floor = Math.max(0.001, peak * 0.04)
  let pitch = new Float32Array(levels.length)
  let first = -1,
    last = -1
  for (let i = 0; i < pitch.length; i++) {
    if (levels[i]! < floor) continue
    const midi = pitchAt(pcm, i * hop - hop, true)
    if (midi < low - 0.5 || midi > high + 0.5) continue
    pitch[i] = midi
  }
  // 参考附近的音高中位数，减少真实低声区被抬高的机会。
  const raw = pitch.slice()
  let register = 0
  for (let i = 0; i < pitch.length; i++) {
    if (i % 25 === 0) {
      const nearby = raw
        .slice(Math.max(i - 100, 0), i + 125)
        .filter((value) => value > 0)
        .sort()
      register = nearby[Math.floor(nearby.length / 2)] ?? 0
    }
    const midi = raw[i]!
    if (!midi) continue
    pitch[i] = fundamental(pcm, i * hop, midi, register)
  }
  if (detected) pitch = leadPitch(pcm, detected, pitch, levels, floor)
  for (let i = 0; i < pitch.length; i++) {
    if (!pitch[i]) continue
    // 短暂的气声可以跨过，明显停顿或重新起音则另起一句。
    const attack = i >= 3 && levels[i - 1]! < Math.min(levels[i - 3]!, levels[i]!) * 0.4
    if (first !== -1 && (i - last > 8 || attack)) {
      segment(pitch, first, last + 1, notes, !!detected)
      first = -1
    }
    if (first === -1) first = i
    last = i
  }
  if (first !== -1) segment(pitch, first, last + 1, notes, !!detected)
  // 弱尾音常混入高次泛音。只剔除很短且远离前后两音的孤立尖峰，保留持续跳进。
  const filtered = notes.filter(({ midi, start, end }, i) => {
    if (end - start >= 0.14) return true
    // 短促且贴近噪声门限的分轨残留不应抢在主唱前起音。
    let loudest = 0
    for (let j = Math.round(start * 100); j < Math.round(end * 100); j++)
      loudest = Math.max(loudest, levels[j]!)
    if (end - start < 0.11 && loudest < floor * 2.5) return false
    const before = notes[i - 1],
      after = notes[i + 1]
    if (!before || !after || start - before.end > 0.6 || after.start - end > 0.6) return true
    return (
      Math.abs(before.midi - after.midi) > 5 ||
      Math.min(Math.abs(before.midi - midi), Math.abs(after.midi - midi)) < 10
    )
  })
  if (detected) attachStarts(filtered, pcm, pitch, levels, floor)
  return {
    notes: detected ? articulate(filtered, pitch, levels, detected) : filtered,
    pitch,
    levels,
  }
}
