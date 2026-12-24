import { keyboardMap, minOctave, maxOctave } from '@notesprout/music-theory'
import { compileScore, type Bar, type ScoreData } from '../library/score'
import type { Session } from './session'

const maps = Array.from({ length: maxOctave - minOctave + 1 }, (_, i) => {
  const octave = i + minOctave
  const keys = keyboardMap(octave)
  return { octave, keys: new Map(keys.map((k) => [k.midi, k])) }
})

export function fits(score: ScoreData, register: number) {
  const valid = (midi: number) => midi + register * 12 >= 21 && midi + register * 12 <= 108
  return (
    [-1, 0, 1].includes(register) &&
    score.notes.every((n) => n.rest || valid(n.key.midi)) &&
    (score.demo?.every((n) => valid(n.midi)) ?? true)
  )
}

export function transpose(score: ScoreData, register: number) {
  if (!register || !fits(score, register)) return score
  const shift = register * 12
  const bars: Bar[] = score.measures.map((measure) => {
    const pitches = Array<number | null>(8).fill(null)
    for (const note of measure) pitches[note.offset] = note.rest ? 0 : note.key.midi + shift
    return [pitches, measure.map((note) => note.velocity)]
  })
  const shifted: ScoreData = compileScore(
    bars,
    score.bpm,
    score.phrasing?.map(([a, b, m, v]) => [a, b, m + shift, v]),
    score.demo?.map((n) => n.expression),
  )
  if (score.instrumental) shifted.instrumental = true
  if (score.pianoPedal) shifted.pianoPedal = score.pianoPedal
  return shifted
}

// 调整的是物理键位，绝不改变示范的 MIDI 音高。超出键盘时沿用原谱的自动换区。
export function applyRange(score: ScoreData, octave: number): ScoreData {
  const preferred = maps[octave - minOctave]!
  const notes = score.notes.map((note) => {
    if (note.rest) return { ...note, octave }
    const key = preferred.keys.get(note.key.midi)
    return key ? { ...note, key, octave } : note
  })
  const measures = score.measures.map((bar) => bar.map((note) => notes[note.index]!))
  return {
    ...score,
    preferredOctave: octave,
    notes,
    measures,
    nextNote(index) {
      const next = score.nextNote(index)
      return next && notes[next.index]
    },
  }
}

// 快速经过音未必有独立的谱面格，示范期间键盘和提示跟随实际发声。
export function guideNotes(
  score: ScoreData,
  session: Exclude<Session, { mode: 'complete' }>,
  index: number,
) {
  const note = score.notes[index]!
  if (score.precise) {
    const next = score.nextNote(index)
    return { note: note.rest && next ? { ...note, octave: next.octave } : note, next }
  }
  if (session.mode !== 'demo' || session.event === undefined || !score.demo)
    return { note, next: score.nextNote(index) }
  const event = session.event
  function at(i: number) {
    const sound = score.demo?.[i]
    if (!sound) return
    const slot = Math.floor(sound.start / score.eighth)
    const base = score.notes[score.slotIndex[slot]!] ?? note
    const preferred = maps[(score.preferredOctave ?? base.octave) - minOctave]!
    const fallback = maps[base.octave - minOctave]!
    const range = [preferred, fallback, ...maps].find((r) => r.keys.has(sound.midi))!
    return {
      ...base,
      rest: false,
      key: range.keys.get(sound.midi)!,
      octave: range.octave,
      seconds: sound.seconds,
      velocity: sound.velocity,
      touch: sound.velocity < 60 ? '轻弹' : sound.velocity < 85 ? '自然弹' : '稍用力',
    }
  }
  return session.gap
    ? { note: { ...note, rest: true }, next: at(event) }
    : { note: at(event) ?? note, next: at(event + 1) }
}
