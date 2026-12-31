import type { Phrasing } from '../../../../src/library/score/phrasing'
import { melodyGrid } from '../../../../src/transcribe/arrangement/melodyGrid'

export type Pitch = {
  kind: 'pitch'
  index: number
  key: number
  target: number
  /** MIDI × 100。0 表示没有可靠基频。 */
  measured: number
  confidence: number
}

export function pitches(notes: Phrasing, result: Int32Array): Pitch[] {
  const invalid = () => new Error('音高结果与原谱不符，请重新分析。')
  if (!notes.length || result.length !== notes.length * 4) throw invalid()
  return notes.map(([, , key], index) => {
    const i = index * 4,
      target = result[i + 1]!,
      measured = result[i + 2]!,
      confidence = result[i + 3]!
    if (
      result[i] !== key ||
      target < 21 ||
      target > 108 ||
      measured < 0 ||
      measured > 12700 ||
      confidence < 0 ||
      confidence > 1000 ||
      (!measured && confidence) ||
      (key !== target &&
        (![1, 2, 12].includes(Math.abs(target - key)) ||
          confidence < 760 ||
          !measured ||
          Math.abs(measured - target * 100) > 50))
    )
      throw invalid()
    return { kind: 'pitch', index, key, target, measured, confidence }
  })
}

export const pendingPitch = (p: Pitch) =>
  p.key === p.target && !!p.measured && Math.abs(p.measured - p.key * 100) >= 50

// 同一音在一个小节可占多个格，只有写了键号的起点需要更新。
// 分别投影修订前后，保留手动改过的键位、简写行、力度、和弦与歌词。
export function pitchGrid(sheet: Record<string, unknown>, before: Phrasing, after: Phrasing) {
  const { bpm, sections } = sheet
  let count = 0
  if (typeof bpm !== 'number' || bpm < 40 || bpm > 200 || !Array.isArray(sections))
    return { sections, count }
  const project = (notes: Phrasing) =>
    melodyGrid(
      notes.map(([start, end, midi, velocity]) => ({
        start: start / 1000,
        end: end / 1000,
        midi,
        velocity,
      })),
      30 / bpm,
    )
  const previous = project(before),
    next = project(after)
  let number = 0
  const updated = sections.map((section) => {
    if (!Array.isArray(section?.bars)) throw new Error('请检查曲谱段落。')
    const bars = section.bars.map((bar: unknown) => {
      const a = previous(number).pitches,
        b = next(number++).pitches
      if (!bar || typeof bar !== 'object' || !('pitches' in bar) || !Array.isArray(bar.pitches))
        return bar
      const pitches = bar.pitches.map((key: number | null, i: number) => {
        if (key && a[i] === key && b[i] && b[i] !== key) {
          count++
          return b[i]
        }
        return key
      })
      return { ...bar, pitches }
    })
    return { ...section, bars }
  })
  return { sections: updated, count }
}
