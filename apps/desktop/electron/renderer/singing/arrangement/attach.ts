import { projectNotes } from '../../../../src/library/score/performanceScore'
import type { ScoreData } from '../../../../src/library/score/score'
import { profile, type Arrangement, type Parts } from './profile'

let saved: WeakMap<ScoreData, Parts> | undefined
export function sourceParts(score: ScoreData) {
  return saved?.get(score)
}

// 记谱和编辑仍使用八分格。演奏室只按同键的实测起点重投影时间，
// 预览、跟练和示范共用这份谱，不再生成第二份人声或重复落键。
export function attach(parts: Arrangement, input: unknown) {
  if (!profile(parts, input)) return
  const { vocal } = parts,
    step = vocal.eighth
  const times = new Map(input.hand.map(([slot, at]) => [slot, at / 1000]))
  const active = vocal.notes.filter((n) => !n.rest)
  const line = active.map((n) => ({
    start: times.get(n.start) ?? n.start * step,
    midi: n.key.midi,
    seconds: n.seconds,
    velocity: n.velocity,
  }))
  for (const [i, n] of active.entries()) {
    const onset = line[i]!,
      next = line[i + 1]
    const stop = (n.start + n.duration) * step
    const until =
      next && active[i + 1]!.start === n.start + n.duration && active[i + 1]!.measure === n.measure
        ? next.start
        : Math.min(stop, next?.start ?? Infinity)
    onset.seconds = until - onset.start
    if (onset.seconds < 0.04) return
  }
  const projected = projectNotes(line, step, vocal.measures.length)
  let j = 0
  const pianoPedal = projected.notes.map((n) => {
    if (n.rest) return 0
    const old = active[j++]!
    const pedal = vocal.pianoPedal?.[old.index] ?? 0
    const next = line[j]
    if (!next || !times.has(old.start)) return pedal
    const close = Math.abs(n.key.midi - next.midi) < 3
    return Math.min(
      pedal,
      Math.max(0, next.start - (n.start * step + n.seconds)) + (close ? 0.018 : 0.24),
    )
  })
  if (j !== active.length) return
  Object.assign(vocal, projected, { pianoPedal })
  saved ??= new WeakMap()
  saved.set(vocal, input)
}
