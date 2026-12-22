import { keyboardMap, pianoKeys, planOctaves } from '@notesprout/music-theory'

// 原创短曲《窗台上的芽》。每格是一个八分音符，空位延长前音。
// 第二列是每次起音的建议力度，静音位不占力度值。
const bars = [
  [
    [60, 64, 67, null, 69, 67, 64, null],
    [52, 65, 76, 83, 70, 58],
  ],
  [
    [62, 65, 69, 72, 71, null, 67, null],
    [55, 66, 74, 88, 78, 66],
  ],
  [
    [64, 67, 72, null, 74, 72, 69, 65],
    [61, 72, 92, 99, 84, 70, 55],
  ],
  [
    [64, 62, 59, null, 60, null, null, null],
    [68, 64, 54, 48],
  ],
  [
    [67, 69, 72, null, 74, 76, 77, null],
    [64, 79, 94, 84, 75, 62],
  ],
  [
    [76, 74, 72, null, 71, 69, 67, null],
    [65, 78, 96, 88, 72, 58],
  ],
  [
    [64, 65, 67, 69, 67, null, 62, null],
    [60, 68, 77, 89, 74, 59],
  ],
  [
    [65, 64, 59, null, 60, null, null, null],
    [75, 62, 55, 47],
  ],
] as const

export const bpm = 94
export const eighth = 30 / bpm
export const slotsPerBar = 8
export const barCount = bars.length
export const totalSlots = barCount * slotsPerBar
const whiteKeys = pianoKeys.filter((key) => !key.black)
const middleC = whiteKeys.findIndex((key) => key.midi === 60)
const octaves = planOctaves(
  bars.map(([pitches]) =>
    pitches.filter((midi): midi is NonNullable<typeof midi> => midi !== null),
  ),
)
let cursor = 0
export const notes = bars.flatMap(([pitches, strengths], measure) => {
  let onset = 0
  return pitches.flatMap((midi, offset) => {
    if (midi === null) return []
    const degree = whiteKeys.findIndex((key) => key.midi === midi) - middleC + 7
    const octave = octaves[cursor++]!
    const key = keyboardMap(octave).find((key) => key.midi === midi)
    const velocity = strengths[onset++]
    if (!key || velocity === undefined) throw new Error('请检查示范曲的音域与力度标记')
    const next = pitches.findIndex((value, i) => i > offset && value !== null)
    const duration = (next < 0 ? pitches.length : next) - offset
    return [
      {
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

// 显示和播放都按绝对位置索引，换页不重新计时。
export const slotIndex = notes.flatMap((note, index) => Array<number>(note.duration).fill(index))
export const measures = Array.from({ length: barCount }, (_, measure) => {
  const from = slotIndex[measure * slotsPerBar]!
  const to = slotIndex[(measure + 1) * slotsPerBar] ?? notes.length
  return notes.slice(from, to).map((note, local) => ({ ...note, index: from + local }))
})
export function pageFor(index: number, perPage: number) {
  const page = Math.floor(notes[index]!.measure / perPage)
  return { page, first: page * perPage, total: Math.ceil(barCount / perPage) }
}
