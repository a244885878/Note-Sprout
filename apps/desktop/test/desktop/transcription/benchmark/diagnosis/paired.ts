import { summarize, type Note } from '../alignment.ts'
import { countVoiced, voicedCounts } from './voiced.ts'
import type { Trial } from '../experiment.ts'
import { compareSections } from '../window.ts'
import { connections, inspectConnections } from './connections.ts'

type State = 'correct' | 'wrong' | 'missing'
type Timing = 'correct' | 'adjacent' | 'other' | 'silent' | 'excluded'

function counts() {
  return { correct: 0, wrong: 0, missing: 0 }
}

function timings() {
  return { correct: 0, adjacent: 0, other: 0, silent: 0, excluded: 0 }
}

function outcome(note: Note, hit?: Note): State {
  return !hit ? 'missing' : note[2] === hit[2] ? 'correct' : 'wrong'
}

// 只在起点所属的连续可判定区域内读时间中点。被另一段遮蔽打断后
// 即使又有数据，也不能用后面的键位解释前面的起音。
function middle(take: readonly Note[], note: Note, end: number): Timing {
  const at = note[0] + (note[1] - note[0]) / 2
  if (at >= end) return 'excluded'
  let low = 0,
    high = take.length
  while (low < high) {
    const i = (low + high) >>> 1
    if (take[i]![1] <= at) low = i + 1
    else high = i
  }
  const now = take[low]
  if (!now || now[0] > at) return 'silent'
  const diff = Math.abs(now[2] - note[2])
  return diff === 0 ? 'correct' : diff === 1 ? 'adjacent' : 'other'
}

// 复用原有一对一匹配。先保留旧版对每个参照起点的判断，再统计新版
// 的去向。中点只解释失败的起点，不额外计入命中。
function paired(trials: readonly Trial[], from: string, to: string, trusted: boolean) {
  const transitions = { correct: counts(), wrong: counts(), missing: counts() }
  const voicedMs = voicedCounts()
  const adjacent = { before: connections(), after: connections() }
  const midpoint = { wrong: timings(), missing: timings() }
  let adjacentWrong = 0
  const scores = trials.map(({ reference, tracks, sections }) => {
    if (!sections.length || !Object.hasOwn(tracks, from) || !Object.hasOwn(tracks, to))
      throw new Error('每份录音都需要两个版本和至少一个窗口。')
    const ranges = trusted ? sections : sections.map((s) => ({ ...s, ignore: [] }))
    const prior = new Map<number, State>()
    const observeBefore = inspectConnections(tracks[from]!, adjacent.before)
    const before = compareSections(reference, tracks[from]!, ranges, 50, (note, hit, end) => {
      observeBefore(note, hit, end)
      prior.set(note[0], outcome(note, hit))
    })
    const take = tracks[to]!
    const observeAfter = inspectConnections(take, adjacent.after)
    const after = compareSections(reference, take, ranges, 50, (note, hit, end) => {
      observeAfter(note, hit, end)
      const old = prior.get(note[0])!
      const state = outcome(note, hit)
      transitions[old][state]++
      if (state === 'correct') return
      if (hit && Math.abs(hit[2] - note[2]) === 1) adjacentWrong++
      midpoint[state][middle(take, note, end)]++
    })
    countVoiced(voicedMs, reference, tracks[from]!, take, ranges)
    return { before, after }
  })
  return {
    before: summarize(scores.flatMap((s) => s.before)),
    after: summarize(scores.flatMap((s) => s.after)),
    transitions,
    adjacent,
    midpoint,
    voicedMs,
    adjacentWrong,
  }
}

export function diagnose(trials: readonly Trial[], from: string, to: string) {
  if (!trials.length || !from.trim() || !to.trim() || from === to)
    throw new Error('请提供材料及两个不同的对照版本。')
  return { trusted: paired(trials, from, to, true), all: paired(trials, from, to, false) }
}
