import {
  coverage,
  validate,
  countStarts,
  countBreaks,
  align,
  emptyCounts,
  type InspectStart,
  type Note,
} from './alignment.ts'

export type Excerpt = {
  start: number
  end: number
  ignore?: readonly (readonly [number, number])[]
}
type Span = { start: number; end: number; index: number }

export function observedSpans(sections: readonly Excerpt[]) {
  const spans: Span[] = []
  let last = 0
  for (const [index, { start, end, ignore = [] }] of sections.entries()) {
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < last || end <= start)
      throw new Error('窗口须按时间排列且不得重叠。')
    let left = start
    for (const [a, b] of ignore) {
      if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < left || b <= a || b > end)
        throw new Error('请按时间提供窗内不重叠的争议区间。')
      if (left < a) spans.push({ start: left, end: a, index })
      left = b
    }
    if (left < end) spans.push({ start: left, end, index })
    last = end
  }
  return spans
}

function sounding(track: readonly Note[], span: Excerpt) {
  const out: Note[] = []
  for (const [on, off, key] of track) {
    if (on >= span.end) break
    if (off > span.start) out.push([Math.max(on, span.start), Math.min(off, span.end), key])
  }
  return out
}

export function compareSections(
  ref: readonly Note[],
  take: readonly Note[],
  sections: readonly Excerpt[],
  tolerance = 50,
  inspect?: InspectStart,
) {
  validate(ref)
  validate(take)
  const spans = observedSpans(sections)
  const rows = sections.map(() => ({ ...emptyCounts(), validMs: 0 }))
  for (const span of spans) {
    const row = rows[span.index]!
    row.validMs += span.end - span.start
    const times = coverage(sounding(ref, span), sounding(take, span))
    for (const k of Object.keys(times) as (keyof typeof times)[]) row[k] += times[k]
  }
  const unmatched: { extra: Note[]; missing: Note[] } = { extra: [], missing: [] }
  // 相邻窗口保持连续。遮蔽区或未入选片段才切断配对。
  for (let first = 0; first < spans.length;) {
    const start = spans[first]!.start
    let next = first + 1
    while (next < spans.length && spans[next]!.start === spans[next - 1]!.end) next++
    const end = spans[next - 1]!.end
    const starts = ([t]: Note) => t >= start && t < end
    const group = (t: number) => {
      let lo = first,
        hi = next - 1
      while (lo < hi) {
        const m = (lo + hi) >>> 1
        if (t < spans[m]!.end) hi = m
        else lo = m + 1
      }
      return rows[spans[lo]!.index]!
    }
    const rest = countStarts(
      ref.filter(starts),
      take.filter(starts),
      tolerance,
      end,
      group,
      inspect,
    )
    unmatched.extra.push(...rest.extra)
    unmatched.missing.push(...rest.missing)
    countBreaks(sounding(ref, { start, end }), sounding(take, { start, end }), group)
    first = next
  }
  // 让可信起音先配完。被遮蔽的参照最多解释一个相邻的未配对起音。
  // 相反方向仅标出可能的漏音，避免不同版本的参照总数随预测变化。
  const masks = sections.flatMap((s) => s.ignore ?? [])
  if (masks.length) {
    const masked = ([at]: Note) => masks.some(([a, b]) => a <= at && at < b)
    function check(notes: Note[], other: readonly Note[], extra: boolean) {
      const hits = align(notes, other.filter(masked), tolerance)
      for (const [i, j] of hits.entries()) {
        if (j < 0) continue
        const t = notes[i]![0]
        const owner = spans.find(({ start, end }) => start <= t && t < end)!
        const row = rows[owner.index]!
        if (extra) {
          row.uncertainExtra++
          row.extra--
        } else row.uncertainMissing++
      }
    }
    check(unmatched.extra, ref, true)
    check(unmatched.missing, take, false)
  }
  return rows
}

export function compareWindow(
  ref: readonly Note[],
  take: readonly Note[],
  window: Excerpt,
  tolerance = 50,
) {
  return compareSections(ref, take, [window], tolerance)[0]!
}
