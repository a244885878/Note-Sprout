import { analysisRate } from './pitch'

// 弹唱只记一只手能弹的分解和弦。随低音的进入、拨弦强弱和停顿取舍八分格，
// 不把每一拍的鼓声当作拨弦，也不在前奏留白或尾奏已经淡出后凭空弹满。
export function pickingPattern(
  bass: Float32Array,
  harmony: Float32Array,
  step: number,
  count: number,
) {
  const width = analysisRate * step
  const envelope = (signal: Float32Array) =>
    Array.from({ length: count * 8 }, (_, i) => {
      const from = Math.round(i * width)
      const to = Math.min(signal.length, Math.round((i + 0.82) * width))
      let sum = 0
      for (let j = from; j < to; j++) sum += Math.abs(signal[j]!)
      return sum / Math.max(1, to - from)
    })
  const low = envelope(bass)
  const high = envelope(harmony)
  const norm = (values: number[]) => {
    const sorted = values.slice().sort((a, b) => a - b)
    return Math.max(0.0001, sorted[Math.floor(values.length * 0.92)]!, sorted.at(-1)! * 0.2)
  }
  const bottom = norm(low),
    top = norm(high)
  const strength = low.map((value, i) => Math.max(value / bottom, high[i]! / top))
  if (Math.max(...strength) < 0.1) return
  return Array.from({ length: count }, (_, bar) => {
    const line: number[] = []
    for (let j = 0; j < 8; j++) {
      const i = bar * 8 + j
      const power = strength[i]!
      const attack = high[i]! > 1.7 * (high[i - 1] ?? 0) && high[i]! > top * 0.22
      const bassIn = low[i]! > 2.2 * (low[i - 1] ?? 0) && low[i]! > bottom * 0.14
      const quiet = power < 0.045
      const delayed =
        j % 4 === 0 && strength[i + 1]! > Math.max(power * 4, 0.35) && low[i]! < bottom * 0.1
      if (quiet || delayed) {
        line.push(0)
      } else if (j % 2 === 0 || attack || bassIn || line.at(-1) === 0) {
        line.push(
          Math.round(38 + Math.min(power, 1) ** 0.65 * 32 + (j % 4 === 0 || bassIn ? 10 : 0)),
        )
      } else line.push(-1)
    }
    return line
  })
}
