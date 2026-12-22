import { analysisRate, detectNotes, type Onset } from './pitch'
import { pulse } from './pulse'
import { harmonyAt } from './harmony'
import type { Chord } from '../library/arrangement'
export type Stems = {
  voice: Float32Array
  rhythm: Float32Array
  bass: Float32Array
  harmony: Float32Array
}

export function vocalScore({ voice, rhythm, bass, harmony }: Stems) {
  const notes = detectNotes(voice, true).filter((n) => n.midi >= 36 && n.midi <= 88)
  if (!notes.length) throw new Error('没有找到清晰的人声，请选择独奏模式或更换文件。')
  const bpm = pulse(rhythm) || pulse(voice) || 100
  const step = 30 / bpm
  const count = Math.ceil(voice.length / analysisRate / (8 * step))
  const bars = []
  let prior: Onset | undefined,
    last: Chord = 'C',
    head = 0
  for (let i = 0; i < count; i++) {
    const pitches: (number | null)[] = [],
      strengths: number[] = []
    const left = harmonyAt(bass, harmony, i * 8 * step, (i * 8 + 4) * step, last)
    last = harmonyAt(bass, harmony, (i * 8 + 4) * step, (i * 8 + 8) * step, left)
    for (let j = 0; j < 8; j++) {
      const time = (i * 8 + j) * step
      while (head < notes.length && notes[head]!.end <= time) head++
      let winner: Onset | undefined,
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
      let energy = 0
      if (winner) {
        const start = Math.floor(winner.start * analysisRate),
          end = Math.floor(winner.end * analysisRate)
        for (let k = start; k < end; k++) energy += voice[k]! ** 2
        energy = Math.sqrt(energy / Math.max(1, end - start))
      }
      strengths.push(winner ? Math.min(112, Math.round(43 + 115 * Math.sqrt(energy))) : 1)
      prior = winner
    }
    bars.push({ pitches, strengths, symbol: left === last ? left : left + '/' + last })
  }
  const sections = []
  for (let start = 0; start < count; start += 64)
    sections.push({ name: '练习谱', bars: bars.slice(start, start + 64) })
  return { bpm, sections }
}
