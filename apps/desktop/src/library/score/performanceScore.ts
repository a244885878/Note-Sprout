import { planOctaves } from '@notesprout/music-theory'
import type { DemoEvent } from './phrasing'
import { scoreNote, slotsPerBar, type ScoreData } from './score'

// 只投影到演奏室，转谱工具和存储仍使用可编辑的八分格。start、duration 以八分音符为
// 单位但不取整，现有的翻页、选点、预备拍、跟练伴奏都能沿用同一时钟。
export function performanceScore(score: ScoreData): ScoreData {
  if (!score.demo?.length || score.precise) return score
  return { ...score, ...projectNotes(score.demo, score.eighth, score.measures.length) }
}

export function projectNotes(demo: DemoEvent[], eighth: number, bars: number) {
  const totalSlots = bars * slotsPerBar
  const notes: ScoreData['notes'] = []
  const measures = Array.from({ length: bars }, () => [] as ScoreData['notes'])
  const octaves = planOctaves([demo.map((note) => note.midi)])
  const snap = (seconds: number) => {
    const slots = seconds / eighth
    return Math.abs(slots - Math.round(slots)) < 1e-8 ? Math.round(slots) : slots
  }
  function span(from: number, until: number, midi = 0, velocity = 1, octave = 0) {
    // 按键时长包含跨线部分，下一小节的延音只供定位和显示，不要求再次按键。
    let start = from
    while (start < until - 1e-8 && start < totalSlots) {
      const bar = Math.floor(start / slotsPerBar)
      const end = (bar + 1) * slotsPerBar
      const duration = (midi ? until : Math.min(until, end)) - start
      const note = scoreNote(
        midi,
        octave,
        velocity,
        notes.length,
        bar,
        start - bar * slotsPerBar,
        duration,
        eighth,
        start > from && !!midi,
      )
      measures[bar]!.push(note)
      notes.push(note)
      start = end
    }
  }
  let cursor = 0
  for (const [i, n] of demo.entries()) {
    const start = snap(n.start)
    span(cursor, start)
    cursor = snap(n.start + n.seconds)
    span(start, cursor, n.midi, n.velocity, octaves[i]!)
  }
  span(cursor, totalSlots)
  let head = 0
  const slotIndex = Array.from({ length: totalSlots }, (_, slot) => {
    while (notes[head + 1] && notes[head + 1]!.start <= slot) head++
    return head
  })
  return {
    totalSlots,
    precise: true,
    notes,
    measures,
    slotIndex,
    pageFor(index: number, perPage: number) {
      const page = Math.floor(notes[index]!.measure / perPage)
      return { page, first: page * perPage, total: Math.ceil(measures.length / perPage) }
    },
    nextNote(index: number) {
      while (notes[++index]?.rest || notes[index]?.tied) continue
      return notes[index]
    },
  }
}
