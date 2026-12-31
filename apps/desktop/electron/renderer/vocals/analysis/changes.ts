import type { Entry } from '../../../../src/collection/store/context'
import type { Definition } from '../../../../src/importer/files/definition'
import { readExpression } from '../../../../src/library/score/expression'
import { readPhrasing, type Phrasing } from '../../../../src/library/score/phrasing'
import { pitchGrid, type Pitch } from './pitch'
import type { Layer } from './layers'
import { applyGroups, type Group } from '../workers/syllables'

export type Score = Extract<Definition, { format: 'JSON' }>
export type Source = Entry & { data: Score }
export function eligible(row: Entry): row is Source {
  return (
    row.data?.format === 'JSON' &&
    !row.data.sheet.instrumental &&
    Array.isArray(row.data.sheet.phrasing) &&
    row.data.sheet.phrasing.length > 1 &&
    !!row.song.solo.demo?.length
  )
}
export type Edge = {
  kind: 'boundary'
  index: number
  stop: number
  start: number
  repeated: boolean
  amount: number
}

export type Item = Edge | Pitch | Layer | Group
export const changeable = (item: Item) =>
  item.kind === 'boundary' || item.kind === 'syllables' || item.key !== item.target

export function boundaries(notes: Phrasing, result: Int32Array) {
  const invalid = () => new Error('时值复核结果与原谱不符，请重新分析。')
  if (!notes.length || result.length !== notes.length * 4) throw invalid()
  const edges: Edge[] = []
  for (let i = 0; i < notes.length; i++) {
    const [on, off, key, velocity] = notes[i]!
    const p = i * 4
    const start = result[p + 3]!,
      end = result[p + 2]!
    if (
      result[p] !== key ||
      result[p + 1] !== velocity ||
      end - start < 30 ||
      Math.abs(start - on) > 20 ||
      Math.abs(end - off) > 37 ||
      (!i && start !== on) ||
      (i === notes.length - 1 && end !== off)
    )
      throw invalid()
    if (!i) continue
    const left = notes[i - 1]!
    const stop = result[p - 2]!
    // 两侧作为同一项处理。相邻交界可单独采用，各自仍须留下有效时长。
    if (stop > start || stop < left[0] + 30 || start > off - 30) throw invalid()
    const amount = Math.max(Math.abs(stop - left[1]), Math.abs(start - on))
    if (amount)
      edges.push({ kind: 'boundary', index: i, stop, start, amount, repeated: left[2] === key })
  }
  return edges
}

export function applyEdits(notes: Phrasing, edits: Item[]) {
  const next: Phrasing = notes.map((n) => [...n])
  for (const item of edits) {
    if (item.kind === 'syllables') throw new Error('拆合建议需要整组保存。')
    if (item.kind === 'boundary') {
      next[item.index - 1]![1] = item.stop
      next[item.index]![0] = item.start
    } else {
      if (!changeable(item) || item.key !== notes[item.index]?.[2])
        throw new Error('请重新选择要修改的音。')
      next[item.index]![2] = item.target
    }
  }
  return readPhrasing(next, 360)!
}

// 只在本音的表情曲线上取值。延长时沿用端点，不借相邻音的响度和音高。
function moveCurve(raw: unknown, before: Phrasing[number], after: Phrasing[number]) {
  if (before[0] === after[0] && before[1] === after[1] && before[2] === after[2]) return raw
  const curve = readExpression(raw, before[1] - before[0])
  if (!curve) return raw
  const step = curve.step * 1000
  const count = Math.ceil((after[1] - after[0]) / step)
  const shift = Math.round((after[0] - before[0]) / step)
  const move = (values: number[]) =>
    Array.from(
      { length: count },
      (_, i) => values[Math.min(values.length - 1, Math.max(0, i + shift))]!,
    )
  // 小音程去掉原来已经朝目标键偏移的部分，八度修订保留原有相对弯音。
  const delta = after[2] - before[2]
  const center = delta
    ? [...curve.cents].sort((a, b) => a - b)[Math.floor(curve.cents.length / 2)]!
    : 0
  const offset =
    Math.abs(delta) === 12 || delta * center <= 0
      ? 0
      : Math.sign(center) * Math.min(Math.abs(center), Math.abs(delta) * 100)
  return {
    ...curve,
    cents: move(curve.cents.map((c) => Math.max(-350, Math.min(350, c - offset)))),
    levels: move(curve.levels),
    brightness: curve.brightness && move(curve.brightness),
  }
}

export function revisedScore(
  data: Score,
  notes: Phrasing,
  edits: Item[],
  title: string,
  backing: boolean,
  sync = false,
): Score {
  if (!edits.length) throw new Error('请先选择要保留的调整。')
  const curves = data.sheet.expression
  if (edits.every((e): e is Group => e.kind === 'syllables') && Array.isArray(curves)) {
    const edited = applyGroups({ notes, curves }, edits)
    const sheet = {
      ...data.sheet,
      title,
      nativeKey: undefined,
      phrasing: edited.notes,
      expression: edited.curves,
    }
    return { ...data, title, backing, sheet }
  }
  const phrasing = applyEdits(notes, edits)
  const expression =
    Array.isArray(curves) && curves.length === notes.length
      ? curves.map((raw, i) => moveCurve(raw, notes[i]!, phrasing[i]!))
      : curves
  // 标题标明独立的手工修订，避免被当成待升级的旧自动谱。仅在指定同步时调整匹配的练习谱格。
  const sections =
    sync && edits.every((item) => item.kind !== 'boundary')
      ? pitchGrid(data.sheet, notes, phrasing).sections
      : data.sheet.sections
  const sheet = { ...data.sheet, title, phrasing, expression, sections, nativeKey: undefined }
  return { ...data, title, backing, sheet }
}

export function point(ms: number) {
  const s = Math.floor(ms / 1000)
  return (
    Math.floor(s / 60) +
    ':' +
    String(s % 60).padStart(2, '0') +
    '.' +
    String(ms % 1000).padStart(3, '0')
  )
}
