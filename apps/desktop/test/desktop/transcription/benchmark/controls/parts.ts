import { summarize, validate, type Note } from '../alignment.ts'
import { compareSections, observedSpans, type Excerpt } from '../window.ts'
import { tick } from '../../../../../electron/renderer/transcription/engine/input.ts'

// 去掉键位后重新做一次有序一对一匹配。直接累加整谱的命中与错键
// 不能替代这一步，因为整谱先最大化同键匹配，再最大化配对数量。
export function onsetOnly(
  reference: readonly Note[],
  take: readonly Note[],
  sections: readonly Excerpt[],
  tolerance = 50,
) {
  validate(reference)
  validate(take)
  const suppress = ([a, b]: Note): Note => [a, b, 0]
  const s = summarize(
    compareSections(reference.map(suppress), take.map(suppress), sections, tolerance),
  )
  return {
    hits: s.correct,
    expected: s.expected,
    extra: s.extra,
    missing: s.missing,
    f1: s.f1,
    meanOnsetMs: s.meanOnsetMs,
  }
}

// 诊断时提供参照时段，完全落在可见区间内的音才计入。
// 对中间 60% 按实际持续时间取众数。无法发声与并列都不能算对。
// 此处不看起音，所以不能与正常转谱 F1 比高低。
export function pitchGivenIntervals(
  reference: readonly Note[],
  take: readonly Note[],
  sections: readonly Excerpt[],
) {
  validate(reference)
  validate(take)
  const spans = observedSpans(sections)
  const out = { expected: 0, correct: 0, wrong: 0, empty: 0, tied: 0 }
  let first = 0
  for (const [start, end, key] of reference) {
    if (!spans.some((s) => s.start <= start && end <= s.end)) continue
    out.expected++
    // 用五倍整数时钟，避免边缘的浮点舍入打破票数相同的情况。
    const left = 4 * start + end,
      right = start + 4 * end
    while (first < take.length && 5 * take[first]![1] <= left) first++
    const weights = new Map<number, number>()
    for (let j = first; j < take.length; j++) {
      const [a, b, k] = take[j]!
      if (5 * a >= right) break
      const length = Math.min(right, b * 5) - Math.max(left, 5 * a)
      weights.set(k, (weights.get(k) ?? 0) + length)
    }
    const [best, next] = [...weights].sort((a, b) => b[1] - a[1])
    if (!best) out.empty++
    else if (best[1] === next?.[1]) out.tied++
    else if (best[0] === key) out.correct++
    else out.wrong++
  }
  return out
}

// 只问普通起音候选是否存在，未执行路径选择。相邻参照可能共用同一可选帧，
// 也可能另有滑入路径，因此这个结果不能当作能找回的音符数。
export function proposalAccess(
  reference: readonly Note[],
  take: readonly Note[],
  sections: readonly Excerpt[],
  proposals: readonly (readonly number[])[],
) {
  const counts = { hits: 0, missedWithKey: 0, missedOtherKey: 0, missedNoStart: 0 }
  if (sections.some((s) => s.end > proposals.length * tick))
    throw new Error('候选帧没有覆盖评估片段')
  const visible = observedSpans(sections)
  compareSections(reference, take, sections, 50, ([at, , key], hit) => {
    if (hit?.[2] === key) {
      counts.hits++
      return
    }
    const span = visible.find((s) => s.start <= at && at < s.end)!
    let proposed = false
    for (
      let i = Math.ceil(Math.max(span.start, at - 50) / tick);
      i * tick < span.end && i * tick <= at + 50;
      i++
    ) {
      const row = proposals[i]!
      if (row.includes(key)) {
        counts.missedWithKey++
        return
      }
      if (row.length) proposed = true
    }
    if (proposed) counts.missedOtherKey++
    else counts.missedNoStart++
  })
  return counts
}
