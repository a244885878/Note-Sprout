import { context } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/context.ts'
import { frames } from '../../../../../../electron/renderer/transcription/engine/decoder/path.ts'
import { gather } from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import {
  tick,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import { continuousSpans } from '../../controls/pairAccess.ts'
import type { Excerpt } from '../../window.ts'
import { trainingRanges } from '../examples.ts'

/** 每组代表同一时刻、同一个前音。只看同一连续可判区内相邻的两个发声帧。 */
export function examples(
  input: Recording,
  native: Float32Array,
  reference: Note[],
  sections: Excerpt[],
  timing = false,
) {
  const { duration } = trainingRanges(input, reference, [], sections)
  const e = gather(input, duration)
  const frame = frames(e)
  const read = context(input.vocal.frames, native, e.proposals.length, timing)
  const data: number[] = []
  let j = 0
  for (const span of continuousSpans(sections)) {
    let previous = 0
    for (let t = span.start; t < span.end; t += tick) {
      while (reference[j] && reference[j]![1] <= t) j++
      const event = reference[j]
      const key = event && event[0] <= t ? event[2] : 0
      const from = previous
      previous = key
      if (!from || !key) continue
      const current = frame(t / tick)
      const choices: Pick<(typeof current.regular)[number], 'key' | 'edge'>[] = [...current.regular]
      for (const option of [current.head, current.turn]) {
        if (option && !choices.some((v) => v.key === option.key)) choices.push(option)
      }
      // 正确键没有被提议时，这一帧不能训练成保持。评分仍覆盖原区间。
      if (from !== key && !choices.some((x) => x.key === key)) continue
      let first = true
      for (const option of choices) {
        if (option.key === from) continue
        const values = read(t / tick, from, option.key, option.edge)
        data.push(Number(first), Number(option.key === key), ...values)
        first = false
      }
    }
  }
  if (!data.length) throw new Error('录音缺少连续可判的换键选择')
  return Float32Array.from(data)
}
