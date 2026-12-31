import type { Note } from '../alignment.ts'
import { observedSpans, type Excerpt } from '../window.ts'

function tally() {
  return { correct: 0, wrong: 0, silent: 0 }
}
export function voicedCounts() {
  return { correct: tally(), wrong: tally(), silent: tally() }
}

type Status = keyof ReturnType<typeof tally>

// 逐段推进，只在起止边界改变状态。即便参照音在窗口之前已开始，
// 仍累计窗口内的实响时长。旧版、新版都静音的部分也保留。
function reader(track: readonly Note[]) {
  let i = 0
  return (at: number, key: number): [Status, number] => {
    while (i < track.length && track[i]![1] <= at) i++
    const note = track[i]
    if (!note || note[0] > at) return ['silent', note?.[0] ?? Infinity]
    return [note[2] === key ? 'correct' : 'wrong', note[1]]
  }
}

// 两次对照已调用 compareSections 验证三条单声部时间轴。
export function countVoiced(
  totals: ReturnType<typeof voicedCounts>,
  ref: readonly Note[],
  before: readonly Note[],
  after: readonly Note[],
  windows: readonly Excerpt[],
) {
  const old = reader(before),
    current = reader(after)
  let first = 0
  for (const { start, end } of observedSpans(windows)) {
    while (first < ref.length && ref[first]![1] <= start) first++
    for (let i = first; i < ref.length && ref[i]![0] < end; i++) {
      const [on, off, key] = ref[i]!
      const limit = Math.min(off, end)
      let at = Math.max(on, start)
      while (at < limit) {
        const [a, u] = old(at, key),
          [b, v] = current(at, key)
        const next = Math.min(u, v, limit)
        totals[a][b] += next - at
        at = next
      }
    }
  }
}
