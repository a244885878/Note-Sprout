import { demoTrack, type DemoEvent, type Phrasing } from './phrasing'
import { keyboardMap, pianoKeys, planOctaves } from '@notesprout/music-theory'

export type Bar = readonly [readonly (number | null)[], readonly number[]]
export const slotsPerBar = 8
const whiteKeys = pianoKeys.filter((key) => !key.black)
const middleC = whiteKeys.findIndex((key) => key.midi === 60)

export function scoreNote(
  midi: number,
  octave: number,
  velocity: number | undefined,
  index: number,
  measure: number,
  offset: number,
  duration: number,
  eighth: number,
  tied = false,
) {
  // 谱面跨出高音谱表时用八度记号，琴键、声音和提示保留实际音高。
  const rest = midi === 0
  const pitch = rest ? 60 : midi
  let display = pitch
  while (display < 55) display += 12
  while (display > 81) display -= 12
  const natural = display - Number(pianoKeys[pitch - 21]?.black)
  const degree = whiteKeys.findIndex((key) => key.midi === natural) - middleC + 7
  const key = keyboardMap(octave).find((key) => key.midi === pitch)
  if (
    !key ||
    velocity === undefined ||
    !Number.isInteger(velocity) ||
    velocity < 1 ||
    velocity > 127
  )
    throw new Error('请检查音域与力度标记')
  return {
    index,
    tied,
    key,
    octave,
    degree,
    rest,
    shift: (pitch - display) / 12,
    measure,
    offset,
    velocity,
    duration,
    start: measure * slotsPerBar + offset,
    seconds: duration * eighth,
    touch: velocity < 60 ? '轻弹' : velocity < 85 ? '自然弹' : '稍用力',
  }
}

export function compileScore(
  bars: readonly Bar[],
  bpm: number,
  phrasing?: Phrasing,
  expression?: unknown,
) {
  const eighth = 30 / bpm
  const octaves = planOctaves(
    bars.map(([pitches]) => pitches.flatMap((midi) => (midi ? [midi] : []))),
  )
  let cursor = 0,
    played = 0
  const measures = bars.map(([pitches, strengths], measure) => {
    if (pitches.length !== slotsPerBar || pitches[0] == null) throw new Error('小节时值不完整')
    let onset = 0
    return pitches.flatMap((midi, offset) => {
      if (midi === null) return []
      const next = pitches.findIndex((value, i) => i > offset && value !== null)
      const duration = (next < 0 ? pitches.length : next) - offset
      return [
        scoreNote(
          midi,
          midi ? octaves[played++]! : 0,
          strengths[onset++],
          cursor++,
          measure,
          offset,
          duration,
          eighth,
        ),
      ]
    })
  })
  const notes = measures.flat()
  if (!played) throw new Error('曲谱里没有可以弹奏的音符。')
  const slotIndex = notes.flatMap((note) => Array<number>(note.duration).fill(note.index))
  function pageFor(index: number, perPage: number) {
    const page = Math.floor(notes[index]!.measure / perPage)
    return { page, first: page * perPage, total: Math.ceil(bars.length / perPage) }
  }
  function nextNote(index: number) {
    while (notes[++index]?.rest) continue
    return notes[index]
  }
  return {
    nextNote,
    bpm,
    eighth,
    phrasing,
    demo: phrasing && demoTrack(phrasing, expression),
    totalSlots: slotIndex.length,
    notes,
    measures,
    slotIndex,
    pageFor,
  }
}

export type ScoreData = ReturnType<typeof compileScore> & {
  transposition?: number
  picking?: Map<number, { section: string; fingering: string; strings: DemoEvent[] }>
  preferredOctave?: number
  precise?: boolean
  instrumental?: boolean
  pianoPedal?: number[]
}
