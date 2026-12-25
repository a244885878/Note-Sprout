import {
  keyboardMap,
  minOctave,
  maxOctave,
  octaveSpan,
  planOctaves,
  playableMidi,
} from '@notesprout/music-theory'
import type { DemoEvent } from '../library/phrasing'
import { scoreNote, type ScoreData } from '../library/score'
import type { Session } from './session'

const maps = Array.from({ length: maxOctave - minOctave + 1 }, (_, i) => {
  const octave = i + minOctave
  const keys = keyboardMap(octave)
  return { octave, keys: new Map(keys.map((k) => [k.midi, k])) }
})

export function fits(score: ScoreData, register: number, semitones = 0) {
  const shift = register * 12 + semitones
  const valid = (midi: number) => midi + shift >= 21 && midi + shift <= 108
  return (
    Number.isInteger(register) &&
    Number.isInteger(semitones) &&
    score.notes.every((n) => n.rest || valid(n.key.midi)) &&
    (score.demo?.every((n) => valid(n.midi)) ?? true)
  )
}

// 电脑键盘始终能走到两端。少数曲目在映射到顶或到底后还能整体移调，保留这些档位。
export function availableRegisters(score: ScoreData, base: number) {
  let low = minOctave - base
  let high = maxOctave - base
  while (low > -octaveSpan && fits(score, low - 1)) low--
  while (high < octaveSpan && fits(score, high + 1)) high++
  return Array.from({ length: high - low + 1 }, (_, i) => low + i)
}

export function transpose(
  score: ScoreData,
  register: number,
  semitones = 0,
  edges: 'strict' | 'fold' = 'strict',
): ScoreData {
  const shift = register * 12 + semitones
  if (
    !shift ||
    !Number.isInteger(shift) ||
    (edges === 'strict' && !fits(score, register, semitones))
  )
    return score
  // 只重算音高和键位。沿用原来的索引与时值，保留十六分音符、跨线延音和同拨弦。
  const pitch = (midi: number) => playableMidi(midi + shift)
  const move = (event: DemoEvent) => ({ ...event, midi: pitch(event.midi) })
  const groups = score.precise ? [score.notes] : score.measures
  const octaves = planOctaves(
    groups.map((bar) => bar.filter((n) => !n.rest).map((n) => pitch(n.key.midi))),
  )
  let played = 0
  const notes = score.notes.map((n) =>
    n.rest
      ? n
      : scoreNote(
          pitch(n.key.midi),
          octaves[played++]!,
          n.velocity,
          n.index,
          n.measure,
          n.offset,
          n.duration,
          score.eighth,
          n.tied,
        ),
  )
  const picking: ScoreData['picking'] = score.picking && new Map()
  if (picking && score.picking) {
    for (const [index, pick] of score.picking) {
      picking.set(index, { ...pick, strings: pick.strings.map(move) })
    }
  }
  return {
    ...replaceNotes(score, notes),
    transposition: shift,
    phrasing: score.phrasing?.map(([a, b, m, v]) => [a, b, pitch(m), v]),
    demo: score.demo?.map(move),
    picking,
  }
}

// 调整的是物理键位，绝不改变示范的 MIDI 音高。超出键盘时沿用原谱的自动换区。
export function applyRange(score: ScoreData, octave: number): ScoreData {
  const preferred = maps[octave - minOctave]!
  const notes = score.notes.map((note) => {
    if (note.rest) return { ...note, octave }
    const key = preferred.keys.get(note.key.midi)
    return key ? { ...note, key, octave } : note
  })
  return { ...replaceNotes(score, notes), preferredOctave: octave }
}

function replaceNotes(score: ScoreData, notes: ScoreData['notes']): ScoreData {
  const measures = score.measures.map((bar) => bar.map((note) => notes[note.index]!))
  return {
    ...score,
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
