import {
  checkRecording,
  tick,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import {
  gather,
  type Evidence,
} from '../../../../../../electron/renderer/transcription/engine/evidence/blend.ts'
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

type Options = {
  includeHits?: boolean
  enumerate?: boolean
  transfer?: TransferMode
  signal?: AbortSignal
  onFailedStart?: (note: Note) => void
}

// 只输出逐对的匿名归因与代价，不返回参照、曲名、绝对时码或原始路径。
export function study(
  recording: Recording,
  reference: Note[],
  sections: readonly Excerpt[],
  options: Options = {},
) {
  const ms = checkRecording(recording, options.signal)
  return studyPrepared(gather(recording, ms, options.signal), ms, reference, sections, options)
}

// 离线对照必须从独立准备的声学证据重放。先逐音核对无约束结果，再读取参照。
export function studyPrepared(
  e: Evidence,
  ms: number,
  reference: Note[],
  sections: readonly Excerpt[],
  options: Options & { contrast?: { before: Note[]; expected: Note[] } },
) {
  const { includeHits, signal, onFailedStart, contrast } = options
  const search = replay(e, ms, signal, options.transfer)
  const take = timeline(search.base, ms)
  if (
    contrast &&
    (take.length !== contrast.expected.length ||
      take.some(([a, b, k], i) => {
        const q = contrast.expected[i]!
        return a !== q[0] || b !== q[1] || k !== q[2]
      }))
  )
    throw new Error('无约束重放与完整预测不一致')
  if (!sections.length || sections.some((s) => s.end > ms) || reference.some((q) => q[1] > ms))
    throw new Error('参照时钟超出录音范围或窗口为空')
  const prior = contrast && matches(reference, contrast.before, sections)
  const spans = continuousSpans(sections)
  const span = ([at]: Note) => spans.find((s) => s.start <= at && at < s.end)!
  const check = availability(sections, e.proposals)
  const normal = matches(reference, take, sections)
  // 同一音可能同时接通前后两对。按参照起点复用反向对照，不能重复计功。
  function remove(note: Note) {
    const { result, gap, parts } = search.exclude(target(note, span(note)))
    const alt = timeline(result, ms)
    const after = matches(reference, alt, sections)
    return {
      gap,
      parts,
      effect: effect(normal, after),
      replacement: explain(note, after.hits.get(note[0]), alt, span(note)),
    }
  }
  const removed = new Map<number, number>()
  const exclusions: ReturnType<typeof remove>[] = []
  function support(note: Note) {
    const at = note[0]
    if (!prior || prior.hits.get(at)?.[2] === note[2] || normal.hits.get(at)?.[2] !== note[2])
      return
    if (!removed.has(at)) {
      exclusions.push(remove(note))
      removed.set(at, exclusions.length)
    }
    return removed.get(at)
  }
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
  let ordinal = 0
  for (const { first, second, intact, repeated, tight } of normal.pairs.values()) {
    ordinal++
    const was = prior?.pairs.get(second[0])?.intact
    if (prior && was === undefined) throw new Error('原始路径与重放路径的参照位置不一致')
    if (intact && !includeHits && was !== false) continue
    const a = target(first, span(first)),
      b = target(second, span(second))
    const result = search.constrain(a, b)
    const current = (note: Note) => explain(note, normal.hits.get(note[0]), take, span(note))
    const regular = check(first, second)
    const covered = connected(search.base, a, b)
    const reason = {
      comparison: prior
        ? {
            ordinal,
            was,
            excluded: intact
              ? [support(first), support(second)].filter((x) => x !== undefined)
              : [],
          }
        : undefined,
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
  return {
    totals: normal.totals,
    failedStarts: failed.size,
    items,
    exclusions: prior ? exclusions : undefined,
  }
}
