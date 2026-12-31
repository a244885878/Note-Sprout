import { readExpression } from '../../../../../src/library/score/expression'
import type { Phrasing } from '../../../../../src/library/score/phrasing'
import { measuredCurve } from '../../../../../src/importer/vocal/vocalTurns'
import { frame, type Voice } from '../../analysis/frames.ts'

export function shortContacts(v: Voice, track: Phrasing, curves: unknown[]) {
  // 现有整句测量要在每侧留出约 110 ms。快句改用两个音各自
  // 内部的短窗作为参照，不能把前一键的重音算成下一键前的休止。
  function baseline(first: number, last: number, key: number) {
    const levels: number[] = []
    for (let i = frame(first); i <= frame(last); ++i)
      if (
        v.confidence[i]! >= 0.5 &&
        Math.abs(v.pitch[i]! - key) < 0.72 &&
        v.level[i]! > v.floor + 5
      )
        levels.push(v.level[i]!)
    if (levels.length < 5) return
    levels.sort((a, b) => a - b)
    return levels[levels.length >> 1]
  }
  const contacts: [index: number, dipDb: number][] = []
  let out: unknown[] | undefined
  for (let i = 0; i + 1 < track.length; i++) {
    const [a, b, k] = track[i]!,
      [from, to, next] = track[i + 1]!
    if (
      from < b ||
      from - b > 20 ||
      Math.min(b - a, to - from) < 70 ||
      (b - a >= 120 && to - from >= 110)
    )
      continue
    const left = readExpression(curves[i], b - a)
    if (
      !measuredCurve(left) ||
      left.pianoDipDb !== undefined ||
      !measuredCurve(readExpression(curves[i + 1], to - from))
    )
      continue
    const before = baseline(Math.max(a + 15, b - 95), b - 30, k)
    const after = baseline(from + 30, Math.min(from + 95, to - 15), next)
    if (before === undefined || after === undefined) continue
    // 与较弱的元音比较，且只在下一键周围找低谷。谱内空隙已由
    // 演奏端单独留出，按它占 25 ms 均方窗的比例估计自然下降量。
    // 只为超出这部分的收声追加制音，避免同一次换气被演奏两次。
    const rest = -10 * Math.log10(1 - (from - b) / 25)
    const dip = Math.min(before, after) - v.range(from - 20, from + 15).low - rest
    out ??= curves.slice()
    const pianoDipDb = Math.round(10 * Math.min(30, Math.max(0, dip))) / 10
    contacts.push([i, pianoDipDb])
    out[i] = { ...left, pianoDipDb }
  }
  return { curves: out ?? curves, contacts }
}
