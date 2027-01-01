import { tick } from '../../../../../electron/renderer/transcription/engine/input.ts'
import type { Note } from '../alignment.ts'
import { compareSections, observedSpans, type Excerpt } from '../window.ts'
import { connections, inspectConnections } from '../diagnosis/connections.ts'

function access() {
  return { ordered: 0, collision: 0, missingKey: 0, missingStart: 0 }
}

// 与 compareSections 一致。两个可判窗口首尾相接时，切窗本身不会切断起音容差。
export function continuousSpans(sections: readonly Excerpt[]) {
  const regions: { start: number; end: number }[] = []
  for (const { start, end } of observedSpans(sections)) {
    const last = regions.at(-1)
    if (last?.end === start) last.end = end
    else regions.push({ start, end })
  }
  return regions
}

// 只查普通候选能否按时间先后覆盖两个起点。共享一帧不能当作两个起音。
// 先后两帧可能来自同一次发声，仍须另外检验声学证据、持续时间和整句约束。
export function pairAccess(
  reference: readonly Note[],
  take: readonly Note[],
  sections: readonly Excerpt[],
  proposals: readonly (readonly number[])[],
) {
  const classify = availability(sections, proposals)
  const intact = access(),
    failed = access()
  const inspect = inspectConnections(take, connections(), ({ intact: ok, first, second }) => {
    const row = ok ? intact : failed
    row[classify(first, second)]++
  })
  compareSections(reference, take, sections, 50, inspect)
  return { intact, failed }
}

export function availability(
  sections: readonly Excerpt[],
  proposals: readonly (readonly number[])[],
) {
  const spans = continuousSpans(sections)
  if (sections.some((s) => s.end > proposals.length * tick))
    throw new Error('候选帧没有覆盖评估片段')
  function available([at, , key]: Note) {
    const s = spans.find((v) => v.start <= at && at < v.end)!
    let start = false
    const keys: number[] = []
    for (
      let i = Math.ceil(Math.max(s.start, at - 50) / tick);
      i * tick < s.end && i * tick <= at + 50;
      i++
    ) {
      const row = proposals[i]!
      if (row.length) start = true
      if (row.includes(key)) keys.push(i)
    }
    return { start, keys }
  }
  return (first: Note, second: Note): keyof ReturnType<typeof access> => {
    const a = available(first),
      b = available(second)
    if (!a.start || !b.start) return 'missingStart'
    if (!a.keys.length || !b.keys.length) return 'missingKey'
    if (a.keys[0]! >= b.keys.at(-1)!) return 'collision'
    return 'ordered'
  }
}
