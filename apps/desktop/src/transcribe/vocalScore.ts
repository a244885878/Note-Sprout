import { analysisVersion } from './version'
import { contour } from './contour'
import { vocalLine } from './vocals'
import { syllables } from './syllables'
import type { Phrasing } from '../library/phrasing'
import { analysisRate, type Onset } from './pitch'
import { pickingPattern } from './picking'
import { pulse } from './pulse'
import { harmonyAt, tonalPrior } from './harmony'
import type { Chord } from '../library/arrangement'
export type Stems = {
  voice: Float32Array
  tempo?: number
  isolatedChords?: [Chord, Chord][]
  detected?: Float32Array
  rhythm: Float32Array
  bass: Float32Array
  harmony: Float32Array
}

// 录音中持续元音的响度不能直接当成每次敲键的力度。以一口气为界，
// 按前后一拍的音高、时值和响度找重心，弱起、经过音和收句轻带。
function dynamics(notes: (Onset & { velocity: number })[], bpm: number) {
  const beat = 60 / bpm
  const strengths = notes.map((note, i) => {
    let count = 1,
      center = note.midi,
      volume = note.velocity
    let before = 0,
      after = 0
    for (const direction of [-1, 1]) {
      let current = note
      for (let j = i + direction; notes[j]; j += direction) {
        const other = notes[j]!
        const gap = direction < 0 ? current.start - other.end : other.start - current.end
        const distance = Math.abs(other.start - note.start) / beat
        if (gap > 0.24 || distance > 1.6) break
        const weight = 1 / (1 + distance)
        center += other.midi * weight
        volume += other.velocity * weight
        count += weight
        if (direction < 0) before++
        else after++
        current = other
      }
    }
    const stretch = Math.min(1, (note.end - note.start) / beat)
    const slope = Math.min(6, Math.max(-6, (note.midi - center / count) * 2))
    const repeat = before && notes[i - 1]!.midi === note.midi
    const edge = before && after ? 0 : after ? 6 : 9
    const accent = stretch * 19 - 15 + slope - edge - (repeat ? 6 : 0)
    const level = note.velocity * 0.72 + (volume / count) * 0.28
    return Math.max(28, Math.min(100, Math.round(level + accent)))
  })
  notes.forEach((n, i) => {
    n.velocity = strengths[i]!
  })
}

export function sing(voice: Float32Array, detected?: Float32Array, bpm = 120) {
  const { notes: raw, pitch, levels } = vocalLine(voice, detected)
  const onsets = detected ? syllables(raw, pitch, levels, detected, bpm, voice) : raw
  const expression: ReturnType<typeof contour>[] = []
  const notes = onsets.map((note) => {
    const start = Math.round(note.start * analysisRate),
      end = Math.round(note.end * analysisRate)
    let energy = 0
    for (let k = start; k < end; k++) energy += voice[k]! ** 2
    const rms = Math.sqrt(energy / (end - start))
    expression.push(contour(note, pitch, levels, rms, voice))
    const velocity = Math.min(112, Math.round(19 + 167 * Math.sqrt(rms)))
    return { ...note, velocity }
  })
  if (detected) dynamics(notes, bpm)
  if (!notes.length) throw new Error('没有找到清晰的人声，请选择独奏模式或更换文件。')
  // 谱面保持八分音符精度，示范另存原唱的毫秒时间，含切分、弱起及跨小节长音。
  const phrasing: Phrasing = notes.map((n) => [
    Math.round(n.start * 1000),
    Math.round(n.end * 1000),
    n.midi,
    n.velocity,
  ])
  return { notes, phrasing, expression }
}
export function vocalScore({
  voice,
  rhythm,
  bass,
  harmony,
  detected,
  tempo,
  isolatedChords,
}: Stems) {
  const bpm = tempo || pulse(rhythm) || pulse(voice) || 100
  const { notes, phrasing, expression } = sing(voice, detected, bpm)
  const step = 30 / bpm
  const count = Math.ceil(voice.length / analysisRate / (8 * step))
  const patterns = pickingPattern(bass, harmony, step, count)
  const bars = []
  const offset = patterns?.offset ?? 0
  const priorKey = tonalPrior(notes)
  let prior: (typeof notes)[number] | undefined,
    last: Chord = 'C',
    head = 0
  for (let i = 0; i < count; i++) {
    const pitches: (number | null)[] = [],
      strengths: number[] = []
    const strum = patterns?.lines[i]?.strum
    const chorus = patterns?.lines[i]?.chorus ?? false
    // 先找整小节的和弦。尾部低音消失时让和声自然延续，避免将吉他残响
    // 或下小节的预备音误认成另一次换和弦。
    const start = i * 8
    const downbeat = start + offset
    const sounding = (j: number) => !strum || strum.slice(j, j + 4).some((n) => n > 0)
    const whole: Chord =
      sounding(0) || sounding(4)
        ? harmonyAt(bass, harmony, downbeat * step, (start + 8) * step, last, priorKey)
        : last
    // 旧曲库的分轨分析留下了独立贝斯的证据。混合伴奏中还包含底鼓，
    // 整小节稳定的原和弦比从混合低频重新猜测更可靠。
    const old = isolatedChords?.[i]
    const stable = old && old[0] === old[1] ? old[0] : undefined
    const left: Chord =
      stable ??
      (!sounding(0)
        ? whole
        : harmonyAt(bass, harmony, downbeat * step, (downbeat + 4) * step, whole, priorKey))
    last =
      stable || !sounding(4) || patterns?.lines[i]?.fade
        ? left
        : harmonyAt(bass, harmony, (start + 4) * step, (start + 8) * step, whole, priorKey)
    for (let j = 0; j < 8; j++) {
      const time = (i * 8 + j) * step
      while (head < notes.length && notes[head]!.end <= time) head++
      let winner: (typeof notes)[number] | undefined,
        best = Math.min(0.047, step * 0.2)
      for (let k = head; k < notes.length && notes[k]!.start < time + step; k++) {
        const note = notes[k]!
        const overlap = Math.min(time + step, note.end) - Math.max(time, note.start)
        if (overlap > best) {
          best = overlap
          winner = note
        }
      }
      if (j && winner === prior) {
        pitches.push(null)
        continue
      }
      pitches.push(winner?.midi ?? 0)
      strengths.push(winner?.velocity ?? 1)
      prior = winner
    }
    bars.push({
      pitches,
      strengths,
      strum,
      chorus,
      beatOffset: offset,
      symbol: left === last ? left : left + '/' + last,
    })
  }
  // 按织体分段，为剩余小节预留足够的段落，保持曲谱协议的 32 段上限。
  const sections = []
  for (let start = 0; start < count;) {
    const chorus = bars[start]!.chorus
    let end = start + 1
    while (
      end < count &&
      end - start < 64 &&
      (bars[end]!.chorus === chorus || sections.length + 1 + Math.ceil((count - end) / 64) >= 32)
    )
      end++
    sections.push({ name: chorus ? '强奏段' : '主段', chorus, bars: bars.slice(start, end) })
    start = end
  }
  // 只有模型确实运行后才记为新版。网络中断时保留可演奏的基础谱，日后可再分析。
  return {
    bpm,
    sections,
    phrasing,
    expression,
    vocalAnalysis: detected ? analysisVersion : 'periodic',
  }
}
