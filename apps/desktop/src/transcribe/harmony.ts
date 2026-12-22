import { voicings, type Chord } from '../library/arrangement'
import { analysisRate } from './pitch'

// 分开统计低音基频与和声中的音级，避免把主唱的经过音直接当作和弦根音。
function chroma(signal: Float32Array, start: number, end: number, low: number, high: number) {
  const values = new Float64Array(12)
  for (let n = low; n <= high; n++) {
    const w = 2 * Math.cos((2 * Math.PI * 440 * 2 ** ((n - 69) / 12)) / analysisRate)
    let sum = 0
    for (let i = start; i < end; i += 1600) {
      let a = 0,
        b = 0
      const limit = Math.min(end, i + 1600)
      for (let j = i; j < limit; j++) {
        const next = signal[j]! + w * a - b
        b = a
        a = next
      }
      sum += Math.sqrt(Math.max(0, a * a + b * b - w * a * b))
    }
    values[n % 12] = values[n % 12]! + sum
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
) {
  const from = Math.floor(start * analysisRate)
  const to = Math.min(bass.length, Math.floor(end * analysisRate))
  if (to - from < 400) return last
  const low = chroma(bass, from, to, 28, 54)
  const chord = chroma(other, from, to, 45, 83)
  let best = 0,
    match = last
  for (const name of names) {
    const root = voicings[name][0]
    const score =
      1.7 * low(root) +
      0.25 * low(root + 7) +
      chord(root) +
      chord(root + (name.endsWith('m') ? 3 : 4)) +
      0.75 * chord(root + 7) +
      (name === last ? 0.16 : 0)
    if (score > best) {
      match = name
      best = score
    }
  }
  return match
}
