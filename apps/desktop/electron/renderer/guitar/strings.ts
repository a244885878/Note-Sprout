import type { Chord, Harmony } from '../../../src/library/score/arrangement'
import type { NativeEngine } from '../playback/audio'

// 由第六弦到第一弦。负数是制音，零是空弦。只列出可验证的标准调弦指法。
export type Grip = Chord | 'Bdim'
export type Frets = readonly [number, number, number, number, number, number]
export const tuning = [40, 45, 50, 55, 59, 64] as const
export const frets: Record<Grip, Frets> = {
  C: [-1, 3, 2, 0, 1, 0],
  Cm: [-1, 3, 5, 5, 4, 3],
  'C#': [-1, 4, 6, 6, 6, 4],
  'C#m': [-1, 4, 6, 6, 5, 4],
  D: [-1, -1, 0, 2, 3, 2],
  Dm: [-1, -1, 0, 2, 3, 1],
  'D#': [-1, -1, 1, 3, 4, 3],
  'D#m': [-1, -1, 1, 3, 4, 2],
  E: [0, 2, 2, 1, 0, 0],
  Em: [0, 2, 2, 0, 0, 0],
  F: [1, 3, 3, 2, 1, 1],
  Fm: [1, 3, 3, 1, 1, 1],
  'F#': [2, 4, 4, 3, 2, 2],
  'F#m': [2, 4, 4, 2, 2, 2],
  G: [3, 2, 0, 0, 0, 3],
  Gm: [3, 5, 5, 3, 3, 3],
  'G#': [4, 6, 6, 5, 4, 4],
  'G#m': [4, 6, 6, 4, 4, 4],
  A: [-1, 0, 2, 2, 2, 0],
  Am: [-1, 0, 2, 2, 1, 0],
  'A#': [-1, 1, 3, 3, 3, 1],
  'A#m': [-1, 1, 3, 3, 2, 1],
  B: [-1, 2, 4, 4, 4, 2],
  Bm: [-1, 2, 4, 4, 3, 2],
  Bdim: [-1, 2, 3, 4, 3, -1],
}
export const keys = 'ASDFGHJ'
export const common: Grip[] = ['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']
export function written(harmony?: Harmony[]) {
  return Array.from(new Set(harmony?.flatMap((bar) => bar.chords) ?? [])).filter((n) =>
    Object.hasOwn(frets, n),
  )
}
export const voices = (shape: Frets) =>
  shape.map((fret, i) => (fret >= 0 ? tuning[i]! + fret : null))
export type Stroke = 'up' | 'down' | number
export const actions = { KeyI: 'up', KeyK: 'down', KeyL: 'mute' } as const
export function stroke(shape: Frets, action: Stroke, spread: number) {
  const pitches = voices(shape)
  const indices =
    typeof action === 'number'
      ? [action]
      : action === 'up'
        ? [5, 4, 3, 2, 1, 0]
        : [0, 1, 2, 3, 4, 5]
  const audible = indices.filter((i) => pitches[i] != null)
  const span = Math.min(45, Math.max(5, spread)) / 1000
  return audible.map((index, i) => ({
    index,
    midi: pitches[index]!,
    delay: i * span,
    velocity:
      typeof action === 'number' ? 76 : Math.round((action === 'up' ? 51 : 59) * (1 - i * 0.047)),
  }))
}

// 琴弦各自持有停音句柄。同音在不同弦上可并存，重拨同弦取消尚未到达的扫弦。
export function strings(audio: Pick<NativeEngine, 'context' | 'play'>) {
  const pending = new Map<number, () => void>()
  function mute() {
    for (const release of pending.values()) release()
    pending.clear()
  }
  function play(shape: Frets, action: Stroke, spread: number) {
    const now = audio.context.currentTime
    const notes = stroke(shape, action, spread)
    for (const note of notes) {
      const { index, midi, delay, velocity } = note
      pending.get(index)?.()
      const time = now + delay
      const release = audio.play(midi, time, 2.3 - index * 0.1, velocity)
      pending.set(index, release)
    }
    return notes
  }
  return { play, mute }
}
