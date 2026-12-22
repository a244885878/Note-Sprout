import { voicings, type Chord } from '../library/arrangement'
import { analysisRate, type Onset } from './pitch'

// 大调与关系小调共用一组音级。只有旋律提供足够证据时才用调内三音消歧，
// 伴奏中明确的离调和弦仍可胜出。长尾音和装饰音不应左右整首的判断。
export function tonalPrior(notes: Onset[]) {
  const weight = new Float64Array(12)
  for (const { start, end, midi } of notes) {
    if (end - start < 0.1) continue
    weight[midi % 12] = weight[midi % 12]! + Math.min(0.5, end - start)
  }
  const total = weight.reduce((sum, n) => sum + n, 0)
  const scale = [0, 2, 4, 5, 7, 9, 11]
  let best = 0,
    key = 0
  for (let i = 0; i < 12; i++) {
    const coverage = scale.reduce((sum, n) => sum + weight[(n + i) % 12]!, 0)
    if (coverage > best) {
      best = coverage
      key = i
    }
  }
  const amount =
    total >= 4 && weight.filter((v) => v > total * 0.012).length >= 5
      ? Math.min(0.48, Math.max(0, (best / total - 0.76) * 2.8))
      : 0
  return (pitch: number) => (scale.includes((pitch - key) % 12) ? amount : 0)
}

// 贝斯至少覆盖低音 B0。低音需要较长的分析窗才能区分半音，
// 上声部则按较短的窗累加，避免同一小节内的拨弦把其他音完全盖住。
function chroma(
  signal: Float32Array,
  start: number,
  end: number,
  low: number,
  high: number,
  frame: number,
) {
  const values = new Float64Array(12)
  const size = Math.min(frame, end - start)
  const block = new Float32Array(size)
  const hann = Float32Array.from(block, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size))
  for (let i = start; i + size <= end; i += Math.ceil(size / 2)) {
    for (let j = 0; j < size; j++) block[j] = signal[i + j]! * hann[j]!
    for (let n = low; n <= high; n++) {
      const w = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((n - 69) / 12)) / analysisRate)
      let a = 0,
        b = 0
      for (let j = 0; j < size; j++) {
        const next = block[j]! + w * a - b
        b = a
        a = next
      }
      values[n % 12] = values[n % 12]! + Math.sqrt(Math.max(0, a * a + b * b - w * a * b))
    }
  }
  const peak = Math.max(...values, 0.01)
  return (n: number) => values[n % 12]! / peak
}
const names = Object.keys(voicings) as Chord[]
export function harmonyAt(
  bass: Float32Array,
  other: Float32Array,
  start: number,
  end: number,
  last: Chord,
  prior: (pitch: number) => number = () => 0,
) {
  const from = Math.floor(start * analysisRate)
  const to = Math.min(bass.length, Math.floor(end * analysisRate))
  if (to - from < 400) return last
  const low = chroma(bass, from, to, 23, 51, 4800)
  const chord = chroma(other, from, to, 45, 83, 2200)
  let best = 0,
    match = last
  for (const name of names) {
    const root = voicings[name][0]
    const third = root + (name.endsWith('m') ? 3 : 4)
    const score =
      1.9 * low(root) +
      0.25 * low(root + 7) +
      chord(root) +
      chord(third) +
      0.75 * chord(root + 7) +
      prior(third) +
      0.5 * prior(root) +
      (name === last ? 0.12 : 0)
    if (score > best) {
      match = name
      best = score
    }
  }
  return match
}
