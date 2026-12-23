import { analysisRate } from './pitch'

// 同一首录音可能有弱起或开头留白。联合低音和伴奏的起音强度估计强拍，
// 证据不足时仍以原来的时间格起拍，不移动人声、歌词和录音时间轴。
export function pickingPattern(
  bass: Float32Array,
  harmony: Float32Array,
  step: number,
  count: number,
) {
  const width = analysisRate * step
  function envelope(signal: Float32Array) {
    const values = Array.from({ length: count * 8 }, (_, i) => {
      const from = Math.round(i * width)
      const to = Math.min(signal.length, Math.round((i + 0.82) * width))
      let sum = 0
      for (let j = from; j < to; j++) sum += Math.abs(signal[j]!)
      return sum / Math.max(1, to - from)
    })
    const sorted = values.slice().sort((a, b) => a - b)
    const peak = Math.max(0.0001, sorted[Math.floor(values.length * 0.92)]!, sorted.at(-1)! * 0.25)
    return values.map((v) => Math.min(1.25, v / peak))
  }
  const low = envelope(bass)
  const high = envelope(harmony)
  const strength = low.map((v, i) => Math.max(v, high[i]!))
  if (Math.max(...strength) < 0.1) return
  const accents = Array<number>(8).fill(0)
  for (let i = 0; i < low.length; i++) {
    const attack =
      Math.max(0, low[i]! - (low[i - 1] ?? 0)) + 0.7 * Math.max(0, high[i]! - (high[i - 1] ?? 0))
    accents[i % 8]! += attack
  }
  const strongest = Math.max(...accents)
  const offset =
    count >= 4 && strongest > count * 0.22 && strongest > accents[0]! * 1.45
      ? accents.indexOf(strongest) % 4
      : 0
  // 以连续小节的能量判断伴奏织体，避免一个鼓点或一次扫弦触发整段变化。
  const power = Array.from({ length: count }, (_, bar) => {
    const from = bar * 8 + offset
    let sum = 0
    for (let j = from; j < from + 8; j++) sum += (low[j] ?? 0) * 0.55 + (high[j] ?? 0) * 0.45
    return sum / 8
  })
  const loud = power.slice().sort((a, b) => a - b)[Math.floor(count * 0.88)]!
  const typical = power.reduce((sum, v) => sum + v, 0) / count
  const lines = power.map((p, bar) => {
    const neighbors = power.slice(Math.max(0, bar - 1), bar + 2)
    const average = neighbors.reduce((s, v) => s + v, 0) / neighbors.length
    const chorus = loud > typical * 1.12 && average > loud * 0.79 && p > loud * 0.58
    const strum: number[] = []
    for (let j = 0; j < 8; j++) {
      const i = bar * 8 + j
      const value = strength[i]!
      const beat = j - offset
      if (beat < 0 || value < 0.05 || p < 0.035) {
        strum.push(0)
        continue
      }
      // 每拍一个主要支点。只在密集段的弱拍插入回拨，快速歌曲留足换指时间。
      const extra = chorus && step >= 0.19 && (beat === 3 || beat === 5)
      const entrance = (strength[i - 1] ?? 0) < 0.05 && value > 0.24
      if (beat % 2 && !extra && !entrance) {
        strum.push(strum.at(-1) === 0 ? 0 : -1)
        continue
      }
      const accent = beat === 0 ? 15 : beat === 4 ? 8 : extra ? -8 : 0
      strum.push(Math.round(43 + Math.min(1, value) ** 0.6 * 16 + accent + (chorus ? 4 : 0)))
    }
    const from = bar * 8
    const early = Math.max(...low.slice(from + offset, from + 4))
    const late = Math.max(...low.slice(from + 4 + offset, from + 8))
    return { strum, chorus, fade: early > 0.18 && late < early * 0.28 }
  })
  return lines.some((line) => line.strum.some((v) => v > 0)) ? { offset, lines } : undefined
}
