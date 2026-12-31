import { keyboardMap, pianoKeys } from '@notesprout/music-theory'
import type { ScoreData } from '../../../src/library/score/score'

export type Layout = 'pro' | 'easy'
export const easyRows = ['ZXCVBNM', 'ASDFGHJ', 'QWERTYU', '1234567']
const naturals = [0, 2, 4, 5, 7, 9, 11]
const accidental = [0, 1, 3, 4, 5]
export const minRange = -3
export const maxRange = (layout: Layout) => (layout === 'easy' ? 2 : 3)
export type Key = ReturnType<typeof keyboardMap>[number]
export type Control = { down: string; reset: string; up: string }
export const controls: Record<Layout, Control> = {
  pro: { down: '1', reset: '4', up: '8' },
  easy: { down: '8', reset: '9', up: '0' },
}

export function code(label: string) {
  return (/^[0-9]$/.test(label) ? 'Digit' : 'Key') + label
}

export function keyRow(layout: Layout, octave: number): Key[] {
  if (!Number.isInteger(octave) || octave < minRange || octave > maxRange(layout))
    throw RangeError('键盘映射超出钢琴音域')
  if (layout === 'pro') return keyboardMap(octave)
  const keys: Key[] = []
  for (const [row, labels] of easyRows.entries()) {
    for (const [col, label] of Array.from(labels).entries()) {
      const midi = 48 + (octave + row) * 12 + naturals[col]!
      const white = pianoKeys[midi - 21]
      const black = pianoKeys[midi + 1 - 21]
      if (white) keys.push({ ...white, label, code: code(label) })
      if (black && accidental.includes(col))
        keys.push({ ...black, label: '⇧' + label, code: 'Shift+' + code(label) })
    }
  }
  return keys
}

export function resolveKey(layout: Layout, physical: string, shifted: boolean) {
  const action = controls[layout]
  if (physical === code(action.down)) return { delta: -1 }
  if (physical === code(action.up)) return { delta: 1 }
  if (physical === code(action.reset)) return { delta: 0 }
  const notes = physicalCodes(layout)
  const sharp = 'Shift+' + physical
  if (shifted && notes.has(sharp)) return { source: sharp }
  if (notes.has(physical)) return { source: physical }
  return null
}

const codes: Partial<Record<Layout, Set<string>>> = {}
function physicalCodes(layout: Layout) {
  return (codes[layout] ??= new Set(keyRow(layout, 0).map((k) => k.code)))
}

// 选曲后原谱仍持有原来的音高和时值。只替换琴面与谱架引用的指法。
export function layoutScore(score: ScoreData, layout: Layout, home: number) {
  if (layout === 'pro') return score
  const preferred = Math.max(minRange, Math.min(maxRange(layout), home))
  const ranges = Array.from({ length: maxRange(layout) - minRange + 1 }, (_, i) => {
    const octave = i + minRange
    return { octave, keys: new Map(keyRow(layout, octave).map((k) => [k.midi, k])) }
  })
  const first = ranges[preferred - minRange]!
  const notes = score.notes.map((n) => {
    if (n.rest) return { ...n, octave: preferred }
    const midi = n.key.midi
    const original = ranges[Math.min(n.octave, maxRange(layout)) - minRange]
    const range = first.keys.has(midi)
      ? first
      : original?.keys.has(midi)
        ? original
        : ranges.find((r) => r.keys.has(midi))
    if (!range) throw Error('谱面音高超出钢琴范围')
    return { ...n, octave: range.octave, key: range.keys.get(midi)! }
  })
  for (let i = notes.length - 2; i >= 0; i--)
    if (notes[i]!.rest) notes[i]!.octave = notes[i + 1]!.octave
  const updated = {
    ...score,
    notes,
    preferredOctave: preferred,
    measures: score.measures.map((measure) => measure.map((n) => notes[n.index]!)),
    nextNote(index: number) {
      const next = score.nextNote(index)
      return next && notes[next.index]
    },
  }
  layouts.set(updated, ranges)
  return updated
}

// 快速经过音在原谱中可能没有独立的格。按当前指法查找同一实际音高。
const layouts = new WeakMap<ScoreData, { octave: number; keys: Map<number, Key> }[]>()
export function demoRange(score: ScoreData, midi: number, fallback: number) {
  const ranges = layouts.get(score)
  if (!ranges) return
  const home = ranges[(score.preferredOctave ?? fallback) - minRange]
  const prior = ranges[fallback - minRange]
  return home?.keys.has(midi)
    ? home
    : prior?.keys.has(midi)
      ? prior
      : ranges.find((r) => r.keys.has(midi))
}
