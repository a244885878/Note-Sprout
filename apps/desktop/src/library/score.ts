import { keyboardMap, pianoKeys, planOctaves } from '@notesprout/music-theory'

export type Bar = readonly [readonly (number | null)[], readonly number[]]
export const slotsPerBar = 8
const whiteKeys = pianoKeys.filter((key) => !key.black)
const middleC = whiteKeys.findIndex((key) => key.midi === 60)

export function compileScore(bars: readonly Bar[], bpm: number) {
  const eighth = 30 / bpm
  const octaves = planOctaves(bars.map(([pitches]) => pitches.filter((midi) => midi !== null)))
  let cursor = 0
  const measures = bars.map(([pitches, strengths], measure) => {
    if (pitches.length !== slotsPerBar || pitches[0] == null) throw new Error('小节时值不完整')
    let onset = 0
    return pitches.flatMap((midi, offset) => {
      if (midi === null) return []
      const degree = whiteKeys.findIndex((key) => key.midi === midi) - middleC + 7
      const index = cursor++
      const octave = octaves[index]!
      const key = keyboardMap(octave).find((key) => key.midi === midi)
      const velocity = strengths[onset++]
      if (!key || key.black || velocity === undefined || velocity < 1 || velocity > 127)
        throw new Error('请检查音域与力度标记')
      const next = pitches.findIndex((value, i) => i > offset && value !== null)
      const duration = (next < 0 ? pitches.length : next) - offset
      return [
        {
          index,
          key,
          octave,
          degree,
          measure,
          offset,
          velocity,
          duration,
          start: measure * slotsPerBar + offset,
          seconds: duration * eighth,
          touch: velocity < 60 ? '轻弹' : velocity < 85 ? '自然弹' : '稍用力',
        },
      ]
    })
  })
  const notes = measures.flat()
  const slotIndex = notes.flatMap((note) => Array<number>(note.duration).fill(note.index))
  function pageFor(index: number, perPage: number) {
    const page = Math.floor(notes[index]!.measure / perPage)
    return { page, first: page * perPage, total: Math.ceil(bars.length / perPage) }
  }
  return { bpm, eighth, totalSlots: slotIndex.length, notes, measures, slotIndex, pageFor }
}

export type ScoreData = ReturnType<typeof compileScore>
