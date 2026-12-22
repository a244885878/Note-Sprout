import { contour } from './contour'
import { vocalLine } from './vocals'
import type { Phrasing } from '../library/phrasing'
import { analysisRate } from './pitch'
import { pickingPattern } from './picking'
import { pulse } from './pulse'
import { harmonyAt, tonalPrior } from './harmony'
import type { Chord } from '../library/arrangement'
export type Stems = {
  voice: Float32Array
  tempo?: number
  detected?: Float32Array
  rhythm: Float32Array
  bass: Float32Array
  harmony: Float32Array
}

export function sing(voice: Float32Array, detected?: Float32Array) {
  const { notes: onsets, pitch, levels } = vocalLine(voice, detected)
  const expression: ReturnType<typeof contour>[] = []
  const notes = onsets.map((note) => {
    const start = Math.round(note.start * analysisRate),
      end = Math.round(note.end * analysisRate)
    let energy = 0
    for (let k = start; k < end; k++) energy += voice[k]! ** 2
    const rms = Math.sqrt(energy / (end - start))
    expression.push(contour(note, pitch, levels, rms, voice))
    return { ...note, velocity: Math.min(112, Math.round(19 + 167 * Math.sqrt(rms))) }
  })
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
export function vocalScore({ voice, rhythm, bass, harmony, detected, tempo }: Stems) {
  const { notes, phrasing, expression } = sing(voice, detected)
  const bpm = tempo || pulse(rhythm) || pulse(voice) || 100
  const step = 30 / bpm
  const count = Math.ceil(voice.length / analysisRate / (8 * step))
  const patterns = pickingPattern(bass, harmony, step, count)
  const bars = []
  const priorKey = tonalPrior(notes)
  let prior: (typeof notes)[number] | undefined,
    last: Chord = 'C',
    head = 0
  for (let i = 0; i < count; i++) {
    const pitches: (number | null)[] = [],
      strengths: number[] = []
    const strum = patterns?.[i]
    const sounding = (j: number) => !strum || strum.slice(j, j + 4).some((n) => n > 0)
    const left: Chord = !sounding(0)
      ? last
      : harmonyAt(bass, harmony, i * 8 * step, (i * 8 + 4) * step, last, priorKey)
    last = !sounding(4)
      ? left
      : harmonyAt(bass, harmony, (i * 8 + 4) * step, (i * 8 + 8) * step, left, priorKey)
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
    bars.push({ pitches, strengths, strum, symbol: left === last ? left : left + '/' + last })
  }
  const sections = []
  for (let start = 0; start < count; start += 64)
    sections.push({ name: '练习谱', bars: bars.slice(start, start + 64) })
  // 只有模型确实运行后才记为新版。网络中断时保留可演奏的基础谱，日后可再分析。
  return { bpm, sections, phrasing, expression, vocalAnalysis: detected ? 'swift-1' : 'periodic' }
}
