import type { Phrasing } from '../../library/score/phrasing'

type Event = { start: number; end: number; midi: number; velocity: number }

// 按小节依次投影，每格取实际重叠最长的音。同一次长按在小节内只记第一次。
export function melodyGrid(notes: Event[], step: number) {
  let head = 0
  return (index: number) => {
    const pitches: (number | null)[] = []
    const strengths: number[] = []
    let prior: Event | undefined
    for (let j = 0; j < 8; j++) {
      const time = (index * 8 + j) * step
      while (head < notes.length && notes[head]!.end <= time) head++
      let winner: Event | undefined,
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
    return { pitches, strengths }
  }
}

// 自动分轨的对象小节保存音高与力度，其他字段（和弦、拨弦和前奏）保持不变。
// 手工谱和没有对象小节的旧格式不重排。
export function reviewedSections(sheet: Record<string, unknown>, phrasing: Phrasing): unknown {
  const { bpm, sections } = sheet
  if (
    typeof bpm !== 'number' ||
    !Array.isArray(sections) ||
    !sections.every(
      (section) =>
        Array.isArray(section?.bars) &&
        section.bars.every(
          (bar: unknown) =>
            bar && typeof bar === 'object' && 'pitches' in bar && 'strengths' in bar,
        ),
    )
  )
    return sections
  const grid = melodyGrid(
    phrasing.map(([start, end, midi, velocity]) => ({
      start: start / 1000,
      end: end / 1000,
      midi,
      velocity,
    })),
    30 / bpm,
  )
  let index = 0
  return sections.map((section) => ({
    ...section,
    bars: section.bars.map((bar: object) => ({ ...bar, ...grid(index++) })),
  }))
}
