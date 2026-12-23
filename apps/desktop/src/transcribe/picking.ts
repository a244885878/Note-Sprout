import { analysisRate, type Onset } from './pitch'

// 一句收住时给歌手留换气的位置。主歌用两拍长音承接，强奏段只收去最后一拍。
// 只省掉已有和弦的重复音，实际换和弦的根音、弱起和原来的停奏都保留。
export function phraseEndings(
  bars: { strum?: number[]; chorus: boolean; symbol: string; pattern?: 'loop' | number[] }[],
  notes: Onset[],
  step: number,
  offset: number,
) {
  let head = 0
  for (const [i, bar] of bars.entries()) {
    const { strum, chorus } = bar
    if (!strum || bar.pattern !== 'loop' || strum[offset]! <= 0) continue
    const start = (i * 8 + offset) * step
    const end = start + 8 * step
    while (head < notes.length && notes[head]!.end < start + step * 2) head++
    let breath = false
    for (let j = head; j < notes.length && notes[j]!.end < end; j++) {
      const release = notes[j]!.end
      if (release <= end - step && (notes[j + 1]?.start ?? Infinity) - release >= step * 2.5)
        breath = true
    }
    const next = bars[i + 1]
    const transition = next && (next.chorus !== chorus || next.pattern !== 'loop')
    if (!breath && !transition) continue
    const last = offset + (chorus ? 6 : 4)
    if (!chorus && bar.symbol.includes('/')) continue
    if (strum[last]! > 0 && strum[last - 1] !== 0) {
      strum[last] = -1
      const landing = last - 2
      if (strum[landing]! > 0) strum[landing] = Math.max(32, strum[landing]! - 4)
    }
  }
}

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
  const strong = power.map((p, bar) => {
    const neighbors = power.slice(Math.max(0, bar - 1), bar + 2)
    const average = neighbors.reduce((s, v) => s + v, 0) / neighbors.length
    return loud > typical * 1.12 && average > loud * 0.74 && p > loud * 0.67
  })
  const lines = power.map((p, bar) => {
    // 一个轻拍小节不应把副歌截断，单个响亮的鼓点也不改变整段指法。
    const adjacent = Number(!!strong[bar - 1]) + Number(!!strong[bar + 1])
    const chorus = adjacent === 2 || (adjacent === 1 && strong[bar]!)
    const strum: number[] = []
    const barStart = bar * 8 + offset
    const barPeak = Math.max(...strength.slice(barStart, bar * 8 + 8))
    const present = barPeak >= 0.1 && p >= 0.035
    let playing = false
    for (let j = 0; j < 8; j++) {
      const i = bar * 8 + j
      const value = strength[i]!
      const beat = j - offset
      if (beat < 0 || !present || (!playing && value < barPeak * 0.08)) {
        strum.push(0)
        continue
      }
      // 低音、轻拍、落点，最后一拍留给换气和换指。慢歌也不在副歌加快拨弦。
      // 真正停奏后重新进入时允许从弱拍开始，避免漏掉只有弱拍的伴奏。
      const entrance = !playing
      playing = true
      if (beat !== 0 && beat !== 2 && beat !== 4 && !(chorus && beat === 6) && !entrance) {
        strum.push(-1)
        continue
      }
      const accent = beat === 0 ? 14 : beat === 4 ? 7 : 0
      strum.push(
        Math.round(
          42 + Math.min(1, 0.35 * value + 0.65 * barPeak) ** 0.6 * 12 + accent + (chorus ? 3 : 0),
        ),
      )
    }
    const from = bar * 8
    const early = Math.max(...low.slice(from + offset, from + 4))
    const late = Math.max(...low.slice(from + 4 + offset, from + 8))
    return { strum, chorus, fade: early > 0.18 && late < early * 0.28 }
  })
  return lines.some((line) => line.strum.some((v) => v > 0)) ? { offset, lines } : undefined
}
