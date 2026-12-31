import { readExpression } from '../../../../src/library/score/expression'
import { readPhrasing, type Phrasing } from '../../../../src/library/score/phrasing'

export type Group = {
  kind: 'syllables'
  index: number
  span: number
  notes: Phrasing
  curves: unknown[]
  trigger: number
  shape: '拆音' | '合音' | '移位'
  repeated: boolean
}
export type Track = { notes: Phrasing; curves: unknown[] }
export type SyllableTask = Track & { pcm: ArrayBuffer; bpm: number }
const invalid = () => new Error('拆合结果和原谱不匹配，请重新复核。')

// 用下一次共同起音切分两版。切点之间必须整体选择，避免只保存拆出的一半或
// 把前一个字的尾音移到下一字。静音空档中的补音和前一个音作为一组。
export function groups(source: Phrasing, after: Track): Group[] {
  if (after.notes === source) return []
  const notes = readPhrasing(after.notes, 360)
  if (!notes || after.curves.length !== notes.length) throw invalid()
  const out: Group[] = []
  let a = 0,
    b = 0
  while (a < source.length && b < notes.length) {
    if (source[a]![0] !== notes[b]![0]) throw invalid()
    const index = a++,
      start = b++
    while (a < source.length || b < notes.length) {
      const left = source[a]?.[0] ?? Infinity,
        right = notes[b]?.[0] ?? Infinity
      if (left === right) break
      if (left < right) a++
      else b++
    }
    const span = a - index,
      count = b - start
    if (span === 1 && count === 1) continue
    if (Math.max(span, count) > 4 || Math.abs(span - count) > 2) throw invalid()
    const proposed = notes.slice(start, b)
    const original = source.slice(index, a)
    const shape = span < count ? '拆音' : span > count ? '合音' : '移位'
    const trigger = shape === '合音' ? original[1]![0] : proposed[1]![0]
    const repeated = proposed.some((n, i) => i > 0 && n[2] === proposed[i - 1]![2])
    const curves = after.curves.slice(start, b)
    if (!proposed.every(([on, end], i) => readExpression(curves[i], end - on))) continue
    out.push({ kind: 'syllables', index, span, notes: proposed, curves, trigger, shape, repeated })
  }
  if (a !== source.length || b !== notes.length) throw invalid()
  return out
}

// 检查均从同一份原谱出发。重复结果只列一次，互相冲突的建议一并搁置。
export function compatible(sets: Group[][]) {
  const sorted = sets.flat().sort((a, b) => a.index - b.index)
  const items: Group[] = []
  for (let i = 0; i < sorted.length;) {
    const group = sorted[i++]!
    let end = group.index + group.span,
      conflict = false
    while (i < sorted.length && sorted[i]!.index < end) {
      const next = sorted[i++]!
      end = Math.max(end, next.index + next.span)
      if (
        next.index !== group.index ||
        next.span !== group.span ||
        JSON.stringify(group.notes) !== JSON.stringify(next.notes)
      )
        conflict = true
    }
    if (!conflict) items.push(group)
  }
  return items
}

export function applyGroups(source: Track, selected: Group[]): Track {
  const notes: Phrasing = [],
    curves: unknown[] = []
  if (source.curves.length !== source.notes.length) throw invalid()
  let at = 0
  for (const group of [...selected].sort((a, b) => a.index - b.index)) {
    const { index, span } = group
    const stop = index + span
    if (
      index < at ||
      span < 1 ||
      stop > source.notes.length ||
      group.notes[0]?.[0] !== source.notes[index]?.[0] ||
      group.notes.length !== group.curves.length ||
      group.notes.length > 4 ||
      span > 4 ||
      group.notes.some(([on, end], i) => !readExpression(group.curves[i], end - on))
    )
      throw invalid()
    notes.push(...source.notes.slice(at, index), ...group.notes)
    curves.push(...source.curves.slice(at, index), ...group.curves)
    at = stop
  }
  notes.push(...source.notes.slice(at))
  curves.push(...source.curves.slice(at))
  return { notes: readPhrasing(notes, 360)!, curves }
}
