import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { measures } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import { frames } from '../../../../../../electron/renderer/transcription/engine/decoder/path.ts'
import { gather } from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import {
  tick,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { continuousSpans } from '../../controls/pairAccess.ts'
import type { Note } from '../../alignment.ts'
import type { Excerpt } from '../../window.ts'
import { trainingRanges } from '../examples.ts'

/** 声音提供哪些起点由候选生成器决定。训练时只看参照键存在的发声帧，
 * 在同一键上区分新起音与延续。可判区首帧不知道左边是否发声，故跳过。 */
export function examples(
  input: Recording,
  reference: Note[],
  sections: Excerpt[],
  fft: Fourier,
  texture = false,
) {
  const { duration } = trainingRanges(input, reference, [], sections)
  const e = gather(input, duration)
  const read = measures(input.vocal.frames, e.proposals.length, fft, undefined, texture)
  const frame = frames(e)
  let j = 0
  const result: number[] = []
  for (const span of continuousSpans(sections)) {
    for (let t = span.start + tick; t < span.end; t += tick) {
      while (reference[j] && reference[j]![1] <= t) j++
      const event = reference[j]
      if (!event || event[0] > t) continue
      const i = t / tick,
        key = event[2],
        f = frame(i)
      const selected =
        f.regular.find((x) => x.key === key) ??
        (f.head?.key === key ? f.head : f.turn?.key === key ? f.turn : undefined)
      if (!selected) continue
      result.push(Number(event[0] === t), ...read(i, selected.edge))
    }
  }
  if (!result.length) throw new Error('缺少符合条件的起音训练样本')
  return Float32Array.from(result)
}
