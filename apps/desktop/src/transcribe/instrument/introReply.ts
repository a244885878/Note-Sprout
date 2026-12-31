import { analysisRate, type Onset } from '../pitch/pitch'

// 窗函数已经在调用处应用。按实际采样率测一个音的强度，允许分数半音。
export function partial(samples: Float32Array, midi: number) {
  if (!samples.length) return 0
  const w = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((midi - 69) / 12)) / analysisRate)
  let a = 0,
    b = 0
  for (const sample of samples) {
    const next = sample + w * a - b
    b = a
    a = next
  }
  return Math.sqrt(Math.max(0, a * a + b * b - w * a * b)) / samples.length
}

function rms(samples: Float32Array) {
  let power = 0
  for (const x of samples) power += x * x
  return Math.sqrt(power / Math.max(1, samples.length))
}

// 有些间奏里的短采样被分到人声轨。虽然能听到的主峰在上方，按周期
// 检测到的音却和刚弹过的拨弦同高，容易被误合成延音。只检查已分出的
// 器乐段，要求多次成句、录音中确有上方音高，并且原基音持续明显更弱。
export function introReplies(
  voice: Float32Array,
  harmony: Float32Array,
  notes: Onset[],
  step: number,
  start: number,
  length: number,
) {
  let head = 0,
    peak = 0
  const slots = Array.from({ length }, (_, i) => {
    const at = (start + i) * step
    while (head < notes.length && notes[head]!.end <= at) head++
    let found: Onset | undefined
    let score = 0
    for (let j = head; j < notes.length && notes[j]!.start < at + step; j++) {
      const note = notes[j]!
      const overlap = Math.min(note.end, at + step) - Math.max(note.start, at)
      if (overlap < Math.max(0.065, 0.31 * step)) continue
      // 换音略抢拍时，后一音还有大半格可以落下，先留住本格的独立短音。
      if (
        found &&
        found.start > at - 0.6 * step &&
        score >= 0.4 * step &&
        note.start >= at + 0.4 * step &&
        note.end > at + 1.35 * step
      )
        break
      const central = note.start <= at + 0.5 * step && note.end > at + 0.5 * step
      const weight = overlap + (central ? 0.25 * step : 0)
      if (weight > score) {
        score = weight
        found = note
      }
    }
    if (!found || found.midi < 48 || found.midi > 64) return
    // 起音比格线早时连同本音的前半段一起核对，不能只测已经衰减的尾巴。
    const from = Math.round(Math.max(0, at - 0.5 * step, found.start) * analysisRate)
    const end = Math.min(voice.length, Math.round(Math.min(at + step, found.end) * analysisRate))
    if (end - from < 480 || at - found.start > 1.6 * step) return
    const balance =
      rms(voice.subarray(from, end)) / Math.max(0.001, rms(harmony.subarray(from, end)))
    // 持续的混响和新拨弦重合时，把强拍交还给伴奏。
    if (at - found.start > 0.7 * step && balance < 0.7) return
    // 滑音会在长窗中抵消，独立比较起音和落音。
    let high = 0,
      low = 0
    const key = found.midi + 12
    const size = Math.min(800, end - from)
    for (const offset of new Set([from, end - size])) {
      const samples = voice.slice(offset, offset + size)
      for (let j = 0; j < samples.length; j++)
        samples[j]! *= 1 - Math.cos((2 * Math.PI * j) / samples.length)
      const strength = (m: number) =>
        Math.max(partial(samples, m), partial(samples, m - 0.45), partial(samples, m + 0.45))
      low = Math.max(low, strength(found.midi))
      high = Math.max(high, strength(key))
    }
    const ratio = high / Math.max(0.0001, low)
    if (ratio < 1 || high < 0.005) return
    peak = Math.max(peak, high)
    return { key, high, ratio, balance }
  })

  const replies = new Map<number, { key: number; velocity: number }>()
  let phrases = 0
  for (let i = 0; i < length;) {
    const first = i
    while (slots[i] && slots[i]!.high >= peak * 0.135) i++
    if (first === i) {
      i++
      continue
    }
    const group = slots.slice(first, i).map((s) => s!)
    // 比较整句的能量比。限制每格对比值的贡献，防止单个强峰拉高全句。
    if (
      group.length < 3 ||
      group.length > 8 ||
      !group.some((s) => s.key !== group[0]!.key) ||
      !group.some((s) => s.high >= peak * 0.42 && s.balance >= 0.5) ||
      group.filter((s) => s.ratio > 3.5).length < 2 ||
      group.reduce((sum, s) => sum + Math.log(Math.min(10, s.ratio)), 0) <
        Math.log(3) * group.length
    )
      continue
    phrases++
    group.forEach(({ key, high }, j) => {
      const velocity = Math.round(63 + 10 * Math.log10(high / peak))
      replies.set(first + j, { key, velocity })
    })
  }
  if (phrases < 2) replies.clear()
  return replies
}
