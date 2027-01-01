import {
  keys,
  lowestKey,
  tick,
  type Recording,
} from '../../../../../electron/renderer/transcription/engine/input.ts'
import {
  layout,
  observations,
  type Sources,
} from '../../../../../electron/renderer/transcription/engine/sequence/observations.ts'
import { validate, type Note } from '../alignment.ts'
import { observedSpans, type Excerpt } from '../window.ts'

// 一份文件只放一整首中的观察区。每行依次为区间起点、键位、是否重新发声和输入特征。
// 区间首帧的发声可能从左边延续而来，不能强行标成新起音。
export function examples(
  input: Recording,
  source: Sources,
  reference: Note[],
  sections: Excerpt[],
  append: (values: Float32Array) => void,
) {
  validate(reference)
  if (reference.some(([, , key]) => key < lowestKey || key >= lowestKey + keys))
    throw new Error('训练标注超出键盘范围')
  const spans = observedSpans(sections)
  const shape = layout(source)
  const row = new Float32Array(3 + shape.common + keys * shape.perKey)
  if (
    !spans.length ||
    spans.some((s) => s.start % tick || s.end % tick) ||
    reference.some(([on, off]) => on % tick || off % tick)
  )
    throw new Error('训练区间和起止须在测量帧边界上')
  let section = 0,
    note = 0
  observations(input, source, (_, duration) => {
    if (sections.at(-1)!.end > duration || reference.some(([, b]) => b > duration))
      throw new Error('训练区间超出录音范围')
    append(Float32Array.of(1, tick, keys, shape.common, shape.perKey))
    return (i, shared, pitch) => {
      const t = i * tick
      while (spans[section] && spans[section]!.end <= t) section++
      const span = spans[section]
      if (!span || t < span.start) return
      while (reference[note] && reference[note]![1] <= t) note++
      const event = reference[note]
      const active = event && event[0] <= t
      row[0] = Number(t === span.start)
      row[1] = active ? event[2] : 0
      row[2] = Number(t !== span.start && event?.[0] === t)
      row.set(shared, 3)
      row.set(pitch, 3 + shared.length)
      append(row)
    }
  })
}
