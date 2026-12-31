import { summarize, validate, type Note } from '../benchmark/alignment.ts'
import { compareSections } from '../benchmark/window.ts'

export type ShiftCheck = {
  length: number
  added: number
  original: readonly Note[]
  padded: readonly Note[]
}

// 两次转谱只加前置静音，保留所有尾音和静音误响。相对一致性不代表与原唱相符。
export function compareLead({ length, added, original, padded }: ShiftCheck, period?: number) {
  const total = length + added
  const radius = 180
  // 先检查原始毫秒数。加上较大的偏移量后，浮点数有可能刚好舍入为整数。
  validate(original)
  if (
    !Number.isSafeInteger(length) ||
    !Number.isSafeInteger(added) ||
    length <= 0 ||
    added <= 0 ||
    total > 360000 ||
    (period != null && (!Number.isSafeInteger(period) || period <= 2 * radius)) ||
    original.some(([, b]) => b > length) ||
    padded.some(([, b]) => b > total)
  ) {
    throw new Error('请检查静音长度、分窗步长与完整录音的毫秒时间轴。')
  }
  const reference: Note[] = original.map(([a, b, k]) => [a + added, b + added, k])
  const intervals = [{ start: 0, end: added, kind: 'prefix' }]
  if (period) {
    // 原音、加静音后两次内部分窗的接缝取并集。两边各 180 ms。
    const seams: number[] = []
    for (const offset of [0, added]) {
      for (let t = offset + period; t < total; t += period) if (t >= added) seams.push(t)
    }
    for (const t of seams.sort((a, b) => a - b)) {
      const prev = intervals[intervals.length - 1]!
      const start = Math.max(added, t - radius),
        end = Math.min(total, t + radius)
      if (prev.kind === 'seam' && prev.end >= start) prev.end = end
      else {
        if (prev.end < start) intervals.push({ start: prev.end, end: start, kind: 'body' })
        intervals.push({ start, end, kind: 'seam' })
      }
    }
  }
  const start = intervals[intervals.length - 1]!.end
  if (start < total) intervals.push({ start, end: total, kind: 'body' })
  const rows = compareSections(reference, padded, intervals, 50)
  const group = (kind: string) => summarize(rows.filter((_, i) => intervals[i]!.kind === kind))
  return { all: summarize(rows), body: group('body'), seam: group('seam'), prefix: group('prefix') }
}
