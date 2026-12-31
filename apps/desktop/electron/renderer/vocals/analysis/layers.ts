import type { Phrasing } from '../../../../src/library/score/phrasing'

export type Layer = {
  kind: 'layers'
  index: number
  key: number
  target: number
  references: number[]
}

const sides = [-2, -1, 1, 2]

// 主线判断来自独立的原生声部复核。这里只为试听寻找相似上下文。
// 全程读取原始谱，不能把刚提出的修改作为另一处的参照。
export function layers(notes: Phrasing, result: Int32Array): Layer[] {
  const invalid = () => new Error('声部复核结果与原谱不符，请重新分析。')
  if (!notes.length || result.length !== notes.length * 4) throw invalid()
  const groups = new Map<string, Map<number, number[]>>()
  const groupAt = new Map<number, Map<number, number[]>>()
  const targetAt = (i: number) => result[4 * i]!
  for (const [i, [on, off, key, velocity]] of notes.entries()) {
    const target = targetAt(i)
    if (
      target < 21 ||
      target > 108 ||
      ![0, 3, 4, 5, 12].includes(Math.abs(key - target)) ||
      result[4 * i + 1] !== velocity ||
      result[4 * i + 2] !== off ||
      result[4 * i + 3] !== on
    )
      throw invalid()
    if (
      i < 2 ||
      i + 2 >= notes.length ||
      off - on < 130 ||
      on - notes[i - 2]![0] > 1600 ||
      notes[i + 2]![0] - on > 1600
    )
      continue
    const signature = sides.map((d) => notes[i + d]![2]).join(',')
    const group = groups.get(signature) ?? new Map<number, number[]>()
    groups.set(signature, group)
    const bucket = group.get(key) ?? []
    bucket.push(i)
    group.set(key, bucket)
    groupAt.set(i, group)
  }
  const items: Layer[] = []
  for (const [i, [on, off, key]] of notes.entries()) {
    const target = targetAt(i)
    const changed = target !== key
    const group = groupAt.get(i)
    const matches: number[] = []
    if (group) {
      for (const [other, indices] of group) {
        if (key === other || (changed && other !== target)) continue
        for (const j of indices) {
          if (!changed && (j <= i || targetAt(j) !== other)) continue
          const [start, end] = notes[j]!
          const delta = start - on
          if (
            Math.abs(delta) < 4000 ||
            Math.abs(end - start - (off - on)) > Math.max(120, (off - on) / 2)
          )
            continue
          if (
            !sides.every(
              (d) =>
                Math.abs(notes[j + d]![0] - notes[i + d]![0] - delta) <=
                (Math.abs(d) === 1 ? 160 : 185),
            )
          )
            continue
          if (matches.every((k) => Math.abs(notes[k]![0] - start) >= 4000)) matches.push(j)
          if (matches.length === 3) break
        }
        if (matches.length === 3) break
      }
    }
    if (changed || matches.length)
      items.push({
        kind: 'layers',
        index: i,
        key,
        target,
        references: matches.sort((a, b) => a - b),
      })
  }
  return items
}
