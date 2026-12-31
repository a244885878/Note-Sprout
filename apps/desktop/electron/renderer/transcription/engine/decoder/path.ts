import { contactLimit } from './contact.ts'
import { reinforcement } from '../evidence/attack/burst/detect.ts'
import { leadIn } from '../phrase/leadIn.ts'
import { transfer, type Transfer } from '../evidence/pitch/transfer.ts'
import { steps, type Step } from '../evidence/pitch/step.ts'
import { shortVowel, type Nucleus } from '../evidence/attack/nucleus.ts'
import { approach, maxApproach, release } from '../phrase/approach.ts'
import { keys, lowestKey, tick } from '../input.ts'
import type { Evidence } from '../evidence/blend.ts'
import { unit } from '../evidence/channel.ts'
import { boundary, type Boundary } from '../evidence/boundary.ts'

type Start = {
  value: number
  at: number
  previous: Note | undefined
  edge: Boundary
  until?: number
  leadIn?: number
  landing?: number
  core?: Nucleus
  burst?: Nucleus
  transferSupport?: number
  stepSupport?: number
}
export type Note = {
  key: number
  start: Start
  end: number
  tail?: number
  release?: number
  shortSupport?: number
}
type Path = { value: number; last: Note | undefined }
type Active = {
  sum: number
  recent: Start[]
  mature?: Start
}

const horizon = 24

function durationCost(ms: number, edge: Boundary) {
  return Math.max(0, 140 - ms) ** 2 * 0.00048 * (edge.detached ? 1 - 0.65 * edge.onset ** 2 : 1)
}

function changeCost(jump: number, edge: Boundary) {
  return 4.75 - 2.6 * edge.onset + (jump === 1 ? 1.55 : jump >= 10 ? 1.2 : 0)
}

// 半马尔可夫路径。短音需要比较不同的持续时间，满 140 ms 后时长代价
// 不再变化，所有更早的起点只须保留得分最高者。长音可一直持续。
function close(s: Active, key: number, end: number, duration: number): Path | undefined {
  const first = s.recent[0]
  if (first && end - first.at >= maxApproach) {
    // 起点相同但持续时间约束不同的普通音和滑入音到这里才完全等价。
    while (s.recent.length && end - s.recent[0]!.at >= maxApproach) {
      const oldest = s.recent.shift()!
      if (!s.mature || oldest.value > s.mature.value) s.mature = oldest
    }
  }
  let shortSupport = 0
  let start = s.mature,
    value = start?.value ?? -Infinity
  for (const trial of s.recent) {
    const ms = Math.min(duration, end * tick) - trial.at * tick
    if (ms < 30 || end < (trial.until ?? 0)) continue
    // 有明确字头的快速短音，时长本身只有较弱的反证；无起声的漂移仍承受完整代价。
    const penalty = durationCost(ms, trial.edge)
    // 必须走完整个稳定元音才能减免。越接近常规时值，减免越小。
    // 保留短音也需要在同一路径竞争中胜过休止和前一音的延续。
    // 起声模型和实测周期可能覆盖相同的一次发声。两项分别走完后取最大值。
    let support = 0
    if (ms < 140) {
      if (trial.core && end >= trial.core.until) support = trial.core.strength
      if (trial.burst && end >= trial.burst.until) support = Math.max(support, trial.burst.strength)
      support *= unit((140 - ms) / 45)
    }
    const score = trial.value - penalty + support * (0.9 * penalty + 1.25)
    if (score > value) {
      start = trial
      value = score
      shortSupport = support
    }
  }
  if (start) return { last: { key, start, end, shortSupport }, value: value + s.sum }
}

function begin(
  paths: Path[],
  rest: Path,
  key: number,
  i: number,
  edge: Boundary,
  step?: Step,
): Start {
  let stepSupport = 0
  let previous = rest.last,
    value = rest.value - 5.4 + 3.25 * edge.onset
  for (const path of paths) {
    const last = path.last!
    const jump = Math.abs(key - last.key)
    // 起音证据只降低换键代价。同键重起没有音高收益，必须有新的发音。
    const cost = jump === 0 ? 7 * (0.595 - edge.repeat) : changeCost(jump, edge)
    // 只减免已复核的这一对键的转换代价。短音的时长、起音和
    // 每一帧是否在该键上发声仍与其余路径一起比较。
    const support = step && step.from === last.key && step.to === key ? step.confidence : 0
    const paid = support ? Math.max(0.18, cost - 5.8 * support) : cost
    if (path.value - paid > value) {
      stepSupport = support
      value = path.value - paid
      previous = last
    }
  }
  return { value, previous, at: i, edge, stepSupport }
}

// 只有确实从左边的平台走到右边的平台时才使用这条路。
// 普通换键照常保留。短音可以由跳变结束，无须强行制造换气。
// 已通过独立声核或前一次换键领取的时长减免不能重复计入。
function crossing(paths: Path[], link: Transfer, i: number, edge: Boundary): Start | undefined {
  const source = paths.find((p) => p.last?.key === link.from)
  const left = source?.last
  if (!source || !left || left.start.at > link.left || left.start.leadIn || left.start.landing)
    return
  const start = left.start
  if (start.previous?.key === left.key && start.previous.end >= start.at - 3) return
  const duration = (i - start.at) * tick
  if (duration <= 130 && !start.transferSupport && start.edge.onset < 0.45 && !start.edge.detached)
    return
  const remaining = durationCost(duration, start.edge) * (1 - (left.shortSupport ?? 0))
  const cost = Math.max(0.21, changeCost(Math.abs(link.from - link.to), edge) - 3 * link.strength)
  const value = source.value - cost + 0.95 * link.strength * remaining
  return {
    at: i,
    edge,
    previous: left,
    value,
    until: link.right,
    transferSupport: link.strength,
    core: { until: link.right, strength: 0.5 * link.strength },
  }
}

function releaseCost(e: Evidence, i: number) {
  const p = e.vocal.points
  // 强收声且相邻声学帧有停顿时，结束在这里比提前丢失字尾更可信。
  const tail = p[i - 1]
  if (!tail || tail.quiet || !p[i]?.quiet) return 0
  return tail.release * tail.presence
}

function pause(paths: Path[], rest: Path, absence = 0, ending?: Path): Path {
  let best = rest
  for (const p of ending ? [...paths, ending] : paths) {
    const value = p.value - 1.2 - absence
    if (value > best.value) best = { value, last: p.last }
  }
  return best
}

// 只允许已经唱稳的同一键通过滑出进入休止。这条路径不能作为换键前驱，
// 也不能回到持续发声中重复领取滑出收益。
function endingAt(e: Evidence, history: Path[][], i: number): Path | undefined {
  const arc = release(e, i)
  if (!arc) return
  const prefix = history[history.length - arc.span]?.find(
    ({ last }) => last && last.key === arc.key && last.start.at <= arc.anchor,
  )
  if (!prefix?.last) return
  return {
    value: prefix.value + arc.value,
    last: { key: arc.key, start: prefix.last.start, end: i + 1, release: arc.span },
  }
}

// 进入休止要有换气空间。在有声但基频不稳的辅音或滑音处，优先比较
// 前后有支撑的键。考察接下来 90 ms 内最弱的发声，真停顿不会被挡住。
function sounding(e: Evidence, i: number) {
  let least = 1
  for (let j = i; j < Math.min(i + 9, e.vocal.points.length); j++) {
    const q = e.vocal.points[j]!
    if (q.quiet) return 0
    least = Math.min(least, q.loud * (0.72 * q.singing + 0.28 * q.confidence))
  }
  return 4.8 * least
}

// 发音转接与休止是两种不同的路径。换字、滑向下一音时，周期性可能先
// 消失。仅当右侧确实选中了另一个起音时，才允许左音延续到这个交界。
// 按帧累加不确定性和耗时，实测静音直接切断，不能把尾声拖进换气。
function contacts(e: Evidence, history: Path[][], i: number, limit: number) {
  const result = [...(history[history.length - 1] ?? [])]
  let penalty = 0
  for (let frames = 1; frames < history.length; frames++) {
    const j = i - frames
    const v = e.vocal.points[j]!
    if (v.quiet || v.level < -58 || v.loud < 0.18) break
    const voicing = Math.max(v.singing, 0.6 * v.confidence)
    penalty += 0.035 + 0.35 * (1 - v.loud) + 0.42 * unit(0.52 - voicing) + 0.009 * frames
    for (const path of history[history.length - 1 - frames]!) {
      const end = Math.max(j, limit)
      result.push({ last: { ...path.last!, end, tail: end - j }, value: path.value - penalty })
    }
  }
  return result
}

// 从头到尾共用一条时间线。每帧先从上一帧的结尾选择前驱，再写当前帧，
// 休止、保持、重起和换音不能在同一帧各自生成一个互相重叠的音符。
export function decode(e: Evidence, duration: number, signal?: AbortSignal) {
  const limit = contactLimit(e.vocal, e.mix)
  const returns = steps(e, signal)
  const active = new Map<number, Active>()
  let rest: Path = { value: 0, last: undefined }
  let paths: Path[] = []
  let ending: Path | undefined
  const history: Path[][] = []
  for (const [i, choices] of e.proposals.entries()) {
    if (i % 128 === 0) signal?.throwIfAborted()
    history.push(paths)
    if (history.length > horizon + 1) history.shift()
    const turn = approach(e, i)
    const from = choices.length || turn ? contacts(e, history, i, limit(i)) : paths
    function enter(key: number, start: Start) {
      let s = active.get(key)
      if (!s) {
        s = { sum: 0, recent: [] }
        active.set(key, s)
      }
      start.value -= s.sum
      s.recent.push(start)
    }
    const link = transfer(e, i)
    for (const key of choices) {
      const start = begin(from, rest, key, i, boundary(e, i, key), returns[i])
      const core = shortVowel(e, i, key, start.edge)
      if (core) start.core = core
      const pulse = e.bursts[i]
      if (pulse?.key === key && i <= pulse.from) start.burst = pulse
      enter(key, start)
      if (link?.to === key) {
        const next = crossing(paths, link, i, start.edge)
        if (next) enter(key, next)
      }
    }
    const head = leadIn(e, i)
    if (head) {
      // 字头本身就解释了短时间的弱基频。不能在同一切口又用
      // contacts 延长前一个音，让它覆盖真实的换气。
      const start = begin(paths, rest, head.key, i, boundary(e, i, head.key))
      start.value += head.credit
      start.until = head.until
      start.leadIn = head.span
      enter(head.key, start)
    }
    if (turn) {
      const start = begin(from, rest, turn.key, i, boundary(e, i, turn.origin))
      // 连唱的回弯须从另一个键连续进入，不能靠在前一个音上
      // 提前收声或重复触发同键获得回弯收益。
      if (!turn.connected || (start.previous?.end === i && start.previous.key !== turn.key)) {
        start.value += turn.credit
        start.until = turn.until
        start.landing = turn.landing
        enter(turn.key, start)
      }
    }
    rest = pause(paths, rest, sounding(e, i) - 1.2 * releaseCost(e, i), ending)
    ending = endingAt(e, history, i)
    paths = []
    for (const [key, s] of active) {
      const observed = e.scores[i * keys + key - lowestKey]!
      s.sum += observed + reinforcement(e.bursts[i], i, key, observed)
      const p = close(s, key, i + 1, duration)
      if (p) paths.push(p)
      // 无近期起点，且连重新从休止进入同一键都更有利，不会再成为最优路径。
      if (!s.recent.length && (!p || p.value < rest.value - 12)) active.delete(key)
    }
  }
  let { last } = pause(paths, rest, 0, ending)
  const selected: Note[] = []
  while (last) {
    selected.push(last)
    last = last.start.previous
  }
  return selected.reverse()
}
