import { sampleRate } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../../alignment.ts'
import { connections, inspectConnections } from '../../diagnosis/connections.ts'
import { compareSections, type Excerpt } from '../../window.ts'

export type Direction = 'earlier' | 'later'
export const samples = Math.round(sampleRate / 1000)

// 音频零点前移时去掉开头、末尾补零，后移时反过来。两路都须逐样本核对。
export function verifyShift(source: Int16Array, shifted: Int16Array, direction: Direction) {
  if (source.length <= samples || shifted.length !== source.length)
    throw new Error('平移录音长度不符')
  const delta = direction === 'later' ? samples : -samples
  for (let i = 0; i < source.length; i++) {
    if (shifted[i] !== (source[i - delta] ?? 0)) throw new Error('录音起点或内容不符')
  }
}

// 只在评价时把整数毫秒时间轴移回原点。原预测和参照遮蔽不变。
export function restore(notes: Note[], direction: Direction) {
  const shift = direction === 'later' ? -1 : 1
  const out: Note[] = []
  for (const [a, b, key] of notes) {
    if (b + shift > 0) out.push([Math.max(0, a + shift), b + shift, key])
  }
  return out
}

// 比较同一份预测在校正前后的配对。只计原先匹配的音，跨进遮蔽区优先于超出容差。
export function edges(reference: Note[], take: Note[], sections: Excerpt[], direction: Direction) {
  const masks = sections.flatMap((s) => s.ignore ?? [])
  const adjusted = restore(take, direction)
  const hits = new Set<number>()
  const linked = new Set<number>()
  const observe = inspectConnections(adjusted, connections(), ({ intact, second }) => {
    if (intact) linked.add(second[0])
  })
  compareSections(reference, adjusted, sections, 50, (note, match, end) => {
    if (match?.[2] === note[2]) hits.add(note[0])
    observe(note, match, end)
  })
  const crossed = new Set<number>()
  const losses = { masked: 0, beyond: 0, other: 0, pairs: 0, pairsAtMask: 0 }
  const before = inspectConnections(take, connections(), ({ intact, first, second }) => {
    if (!intact || linked.has(second[0])) return
    losses.pairs++
    if (crossed.has(first[0]) || crossed.has(second[0])) losses.pairsAtMask++
  })
  compareSections(reference, take, sections, 50, (ref, hit, end) => {
    if (hit && hit[2] === ref[2] && !hits.has(ref[0])) {
      const at = Math.max(0, hit[0] + (direction === 'later' ? -1 : 1))
      if (masks.some(([a, b]) => a <= at && at < b)) {
        losses.masked++
        crossed.add(ref[0])
      } else if (Math.abs(at - ref[0]) > 50) losses.beyond++
      else losses.other++
    }
    before(ref, hit, end)
  })
  return losses
}
