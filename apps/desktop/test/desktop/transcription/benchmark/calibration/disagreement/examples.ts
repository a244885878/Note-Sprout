import { disagreements } from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/measure.ts'
import { observe } from '../../../../../../electron/renderer/transcription/engine/evidence/channel.ts'
import {
  tick,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import type { Excerpt } from '../../window.ts'
import { trainingRanges } from '../examples.ts'

// 只对有明确胜者的测量分歧产生标签。缺声、双方同键、双方都错均不当作原测量正确。
export function examples(
  input: Recording,
  native: Float32Array,
  reference: Note[],
  sections: Excerpt[],
) {
  const { duration, spans } = trainingRanges(input, reference, [], sections)
  const lane = observe(input.vocal, Math.ceil(duration / tick))
  const read = disagreements(input.vocal.frames, lane, native)
  const rows: number[] = []
  let j = 0
  for (const { start, end } of spans) {
    for (let t = start; t < end; t += tick) {
      while (reference[j] && reference[j]![1] <= t) j++
      const note = reference[j]
      if (!note || note[0] > t) continue
      const choice = read(t / tick)
      if (!choice) continue
      const key = note[2]
      if (key === choice.first || key === choice.alternative)
        rows.push(Number(key === choice.alternative), ...choice.row)
    }
  }
  return Float32Array.from(rows)
}
