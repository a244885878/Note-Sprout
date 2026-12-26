import { readExpression } from '../library/expression'
import type { Phrasing } from '../library/phrasing'

export type Stroke = { attack: number; dip?: number }
type Power = (from: number, until: number) => number

// 只在整数毫秒边界留前缀和。六分钟的录音也不需要另存整段浮点音频。
export function measurePower(samples: number, sample: (i: number) => number, origin = 0): Power {
  const length = Math.ceil(samples / 22.05)
  const energy = new Float64Array(length + 1)
  const index = (ms: number) => Math.min(samples, Math.round(ms * 22.05))
  let sum = 0,
    i = 0
  for (let t = 1; t <= length; t++) {
    const end = index(t)
    for (; i < end; i++) sum += sample(i) ** 2
    energy[t] = sum
  }
  return (from, until) => {
    const a = Math.max(0, from - origin)
    const b = Math.min(length, until - origin)
    if (a >= b) return -100
    return 10 * Math.log10(1e-10 + (energy[b]! - energy[a]!) / Math.max(1, index(b) - index(a)))
  }
}

// 人声和琴声都按移动前的同一批窗口比较，不能因为调整了落键就把误差移出测量窗。
export function stroke(power: Power, notes: Phrasing, i: number): Stroke {
  const [start, end] = notes[i]!
  const samples: number[] = []
  for (let t = start; t < Math.min(start + 130, end - 19); t += 10) samples.push(power(t, t + 30))
  samples.sort((a, b) => a - b)
  const middle = (samples.length - 1) / 2
  const median = (samples[Math.floor(middle)]! + samples[Math.ceil(middle)]!) / 2
  const attack = 0.65 * median + 0.35 * power(start + 15, Math.min(start + 140, end - 5))
  const next = notes[i + 1]
  if (!next || next[0] - end >= 100 || Math.min(end - start, next[1] - next[0]) < 90)
    return { attack }

  // 比较前一键末尾、气口和下一字音身。宽窗与中位数抑制单个波峰和颤音。
  const mean = (a: number, b: number) => {
    let level = 0,
      count = 0
    for (let t = a; t < b; t += 5) {
      level += power(t - 15, t + 15)
      count++
    }
    return level / count
  }
  const before = mean(Math.max(start + 5, end - 105), end - 25)
  const after = mean(next[0] + 30, Math.min(next[1], next[0] + 105))
  let bottom = Infinity
  for (let t = end - 25; t < next[0] + 20; t += 5) bottom = Math.min(bottom, power(t - 15, t + 15))
  return { attack, dip: Math.min(before, after) - bottom }
}

export function vocalStrokes(pcm: ArrayBuffer, notes: Phrasing) {
  // 人声来自原音减伴奏。滤掉残留的低鼓和高频齿音，避免把它们误当成
  // 重击或持续的元音。22 050 Hz 下的 135–3550 Hz 二阶 Butterworth
  // 带通以两个二阶节串联，每次测量的延时状态从零开始。
  const audio = new DataView(pcm)
  let a = 0,
    b = 0,
    c = 0,
    d = 0
  const power = measurePower(pcm.byteLength / 2, (i) => {
    const x = 0.13798120198 * (audio.getInt16(2 * i, true) / 32768)
    const y = x + a
    a = 2 * x + 0.70736116952 * y + b
    b = x - 0.27679077939 * y
    const z = y + c
    c = -2 * y + 1.94578145911 * z + d
    d = y - 0.94732125128 * z
    return z
  })
  return notes.map((_, i) => stroke(power, notes, i))
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

// 每对相邻琴键约束的是相对强弱。为每个字保留回到原力度的约束，换气处分句。
// 这组方程只有对角及左右相邻三项，正向消元和反向代入均只走一遍。
export function balanceStrokes(notes: Phrasing, voice: Stroke[], piano: Stroke[]) {
  const count = notes.length
  const diagonal = new Float64Array(count).fill(1)
  const edge = new Float64Array(count)
  const gain = new Float64Array(count)
  for (let i = 1; i < count; i++) {
    const a = notes[i - 1]!,
      b = notes[i]!
    if (
      b[0] - a[1] > 110 ||
      (voice[i - 1]!.dip ?? 0) >= 18 ||
      Math.min(voice[i - 1]!.attack, voice[i]!.attack) < -39 ||
      Math.min(piano[i - 1]!.attack, piano[i]!.attack) < -47
    )
      continue
    const change = (s: Stroke[]) => s[i]!.attack - s[i - 1]!.attack
    const contrast = clamp(change(voice) - change(piano), -4, 4)
    const w = ((a[2] === b[2] ? 4 : 2.2) * Math.min(135, a[1] - a[0], b[1] - b[0])) / 135
    edge[i] = w
    diagonal[i - 1]! += w
    diagonal[i]! += w
    gain[i - 1]! -= w * contrast
    gain[i]! += w * contrast
  }
  for (let i = 1; i < count; i++) {
    const ratio = edge[i]! / diagonal[i - 1]!
    diagonal[i]! -= ratio * edge[i]!
    gain[i]! += ratio * gain[i - 1]!
  }
  for (let i = count - 1; i >= 0; i--) {
    if (i + 1 < count) gain[i]! += edge[i + 1]! * gain[i + 1]!
    gain[i]! /= diagonal[i]!
  }
  return notes.map((_, i) => {
    const sung = voice[i]!.dip,
      played = piano[i]!.dip
    // 前后两字的元音可能连成一片，谷值为负时也保留这种连奏。
    // 清楚的气口多留一点空间，抵消松键后琴弦和房间的余音。
    let damp = 0
    if (sung !== undefined && played !== undefined && played > -8) {
      const breath = clamp((sung - 2) * 0.18, 0, 1.2)
      damp = clamp(1.27 * (clamp(sung, -1.7, 14) - played) + breath, -2.5, 5.5)
    }
    // 小幅补偿力度压缩器的衰减，限制重音和字尾，不把吸气底噪放大。
    const lift = clamp(gain[i]! * 1.3, -2.5, 2.5)
    return {
      pianoBalanceDb: Math.round(lift * 100) / 100,
      pianoDampDb: Math.abs(damp) > 0.15 ? Math.round(damp * 100) / 100 : undefined,
    }
  })
}

export function applyDynamics(
  notes: Phrasing,
  curves: unknown[],
  voice: Stroke[],
  piano: Stroke[],
) {
  if (notes.length !== voice.length || notes.length !== piano.length)
    throw new Error('琴声测量不完整。')
  const balance = balanceStrokes(notes, voice, piano)
  return curves.map((curve, i) => {
    const [start, end] = notes[i]!
    if (readExpression(curve, end - start)?.backingDb === undefined) return curve
    return { ...(curve as object), ...balance[i] }
  })
}
