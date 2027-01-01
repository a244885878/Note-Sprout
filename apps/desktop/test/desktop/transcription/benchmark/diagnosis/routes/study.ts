import {
  checkRecording,
  tick,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { gather } from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
import { summarize, type Note } from '../../alignment.ts'
import { compareSections, type Excerpt } from '../../window.ts'
import { availability, continuousSpans } from '../../controls/pairAccess.ts'
import { connections, inspectConnections } from '../connections.ts'
import type { Route } from './account.ts'
import { replay, target, connected } from './constrain.ts'
import type { TransferMode } from '../../../../../../electron/renderer/transcription/engine/decoder/transfer.ts'

function timeline(path: Route, ms: number) {
  return path.notes.map(({ start, end, key }): Note => [
    start.at * tick,
    Math.min(end * tick, ms),
    key,
  ])
}

function matches(ref: readonly Note[], take: Note[], sections: readonly Excerpt[]) {
  const pairs = new Map<
    number,
    { first: Note; second: Note; intact: boolean; repeated: boolean; tight: boolean }
  >()
  const hits = new Map<number, Note | undefined>()
  const totals = connections()
  const observe = inspectConnections(take, totals, (pair) => pairs.set(pair.second[0], pair))
  const rows = compareSections(ref, take, sections, 50, (note, hit, end) => {
    hits.set(note[0], hit)
    observe(note, hit, end)
  })
  return { pairs, hits, totals, score: summarize(rows) }
}

function effect(before: ReturnType<typeof matches>, after: ReturnType<typeof matches>) {
  let recovered = 0,
    lost = 0
  for (const [at, pair] of before.pairs) {
    const next = after.pairs.get(at)!
    if (pair.intact && !next.intact) lost++
    if (!pair.intact && next.intact) recovered++
  }
  const a = before.score,
    b = after.score
  return {
    recovered,
    lost,
    correct: b.correct - a.correct,
    wrong: b.wrong - a.wrong,
    missing: b.missing - a.missing,
    extra: b.extra - a.extra,
    brokenMs: b.brokenMs - a.brokenMs,
  }
}

function explain(ref: Note, hit: Note | undefined, take: Note[], span: Excerpt) {
  if (hit) return hit[2] === ref[2] ? 'correct' : 'wrong'
  const [at, end, key] = ref
  const candidates = take.filter((q) => q[2] === key)
  const close = candidates.filter(([t]) => Math.abs(t - at) <= 50)
  if (close.some(([t]) => t >= span.start && t < span.end)) return 'competing'
  if (close.length) return 'excluded'
  if (candidates.some(([a, b]) => a < at && b > at)) return 'held'
  if (candidates.some(([a]) => a >= at && a < Math.min(end, span.end))) return 'late'
  return 'absent'
}

// 只输出逐对的匿名归因与代价，不返回参照、曲名、绝对时码或原始路径。
export function study(
  recording: Recording,
  reference: Note[],
  sections: readonly Excerpt[],
  options: {
    includeHits?: boolean
    enumerate?: boolean
    transfer?: TransferMode
    signal?: AbortSignal
    onFailedStart?: (note: Note) => void
  } = {},
) {
  const { includeHits, signal, onFailedStart } = options
  const ms = checkRecording(recording, signal)
  if (!sections.length || sections.some((s) => s.end > ms) || reference.some((q) => q[1] > ms))
    throw new Error('参照时钟超出录音范围或窗口为空')
  const e = gather(recording, ms, signal)
  const search = replay(e, ms, signal, options.transfer)
  const take = timeline(search.base, ms)
  const spans = continuousSpans(sections)
  const span = ([at]: Note) => spans.find((s) => s.start <= at && at < s.end)!
  const check = availability(sections, e.proposals)
  const normal = matches(reference, take, sections)
  const items = []
  const failed = new Map<number, number>()
  function id(note: Note) {
    if (normal.hits.get(note[0])?.[2] === note[2]) return
    if (!failed.has(note[0])) {
      failed.set(note[0], failed.size + 1)
      onFailedStart?.(note)
    }
    return failed.get(note[0])
  }
  for (const { first, second, intact, repeated, tight } of normal.pairs.values()) {
    if (intact && !includeHits) continue
    const a = target(first, span(first)),
      b = target(second, span(second))
    const result = search.constrain(a, b)
    const current = (note: Note) => explain(note, normal.hits.get(note[0]), take, span(note))
    const regular = check(first, second)
    const covered = connected(search.base, a, b)
    const reason = {
      intact,
      repeated,
      tight,
      regular,
      covered,
      timed: covered || connected(search.base, a, b, 'timing'),
      anchors: options.enumerate && !intact ? search.enumerate(a, b) : undefined,
      first: current(first),
      second: current(second),
      errors: [id(first), id(second)].filter((v) => v !== undefined),
    }
    if (!result) {
      items.push({ ...reason, outcome: 'unreachable' as const })
      continue
    }
    const alt = timeline(result.result, ms)
    const after = matches(reference, alt, sections)
    const aligned = after.pairs.get(second[0])!.intact
    const outcome: 'alignment' | 'ranked' | 'pruned' | 'tied' = !aligned
      ? 'alignment'
      : result.gap > 1e-6
        ? 'ranked'
        : result.gap < -1e-6
          ? 'pruned'
          : 'tied'
    items.push({
      ...reason,
      outcome,
      aligned,
      gap: result.gap,
      parts: result.parts,
      effect: effect(normal, after),
    } as const)
  }
  return { totals: normal.totals, failedStarts: failed.size, items }
}
