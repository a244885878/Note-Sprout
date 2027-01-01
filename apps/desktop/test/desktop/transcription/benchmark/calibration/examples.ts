import {
  checkRecording,
  keys,
  lowestKey,
  tick,
  type Recording,
} from '../../../../../electron/renderer/transcription/engine/input.ts'
import {
  pitchFrame,
  pitches,
} from '../../../../../electron/renderer/transcription/engine/sequence/observations.ts'
import { validate, type Note } from '../alignment.ts'
import { observedSpans, type Excerpt } from '../window.ts'

export function trainingRanges(
  input: Recording,
  reference: Note[],
  baseline: Note[],
  sections: Excerpt[],
) {
  const duration = checkRecording(input)
  const spans = observedSpans(sections)
  if (
    !spans.length ||
    sections.at(-1)!.end > duration ||
    spans.some((s) => s.start % tick || s.end % tick)
  )
    throw new Error('校准区间不完整或未对齐')
  for (const track of [reference, baseline]) {
    validate(track)
    if (
      track.some(
        ([a, b, k]) =>
          a % tick ||
          (b !== duration && b % tick) ||
          b > duration ||
          k < lowestKey ||
          k >= lowestKey + keys,
      )
    )
      throw new Error('校准音符越界或未对齐')
  }
  return { duration, spans }
}

/** 只供训练使用。每个未遮蔽、双方发声的帧按参照键、基线键各取四个原始测量。 */
export function examples(
  input: Recording,
  reference: Note[],
  baseline: Note[],
  sections: Excerpt[],
) {
  const { spans } = trainingRanges(input, reference, baseline, sections)
  const read = pitchFrame(input.vocal.frames)
  const rows: number[] = []
  let a = 0,
    b = 0
  for (const { start, end } of spans) {
    for (let t = start; t < end; t += tick) {
      while (reference[a] && reference[a]![1] <= t) a++
      while (baseline[b] && baseline[b]![1] <= t) b++
      const x = reference[a],
        y = baseline[b]
      if (!x || !y || x[0] > t || y[0] > t) continue
      const frame = read(t / tick)
      for (const key of [x[2], y[2]]) {
        const from = (key - lowestKey) * pitches
        for (let j = 0; j < pitches; j++) rows.push(frame[from + j]!)
      }
    }
  }
  return Float32Array.from(rows)
}
