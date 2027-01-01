import { contactLimit } from './contact.ts'
import { jointTransfer, type TransferMode } from './transfer.ts'
import { reinforcement } from '../evidence/attack/burst/detect.ts'
import { leadIn } from '../phrase/leadIn.ts'
import { transfer } from '../evidence/pitch/transfer.ts'
import { steps } from '../evidence/pitch/step.ts'
import { shortVowel } from '../evidence/attack/nucleus.ts'
import { approach, release } from '../phrase/approach.ts'
import { keys, lowestKey } from '../input.ts'
import type { Evidence } from '../evidence/blend.ts'
import { boundary } from '../evidence/boundary.ts'
import {
  absence,
  begin,
  close,
  contacts,
  crossing,
  endingAt,
  horizon,
  pause,
  type Active,
  type Note,
  type Path,
  type Start,
} from './score.ts'

export type { Note } from './score.ts'

// 同一帧的测量只取决于声音。正常解码逐帧用完即丢，离线对照可复用它们。
export function frames(e: Evidence, signal?: AbortSignal) {
  const limit = contactLimit(e.vocal, e.mix)
  const returns = steps(e, signal)
  return (i: number) => {
    if (i % 128 === 0) signal?.throwIfAborted()
    const choices = e.proposals[i]!
    const turn = approach(e, i)
    const head = leadIn(e, i)
    const link = transfer(e, i)
    const regular = choices.map((key) => {
      const edge = boundary(e, i, key)
      const core = shortVowel(e, i, key, edge)
      const pulse = e.bursts[i]
      const burst = pulse?.key === key && i <= pulse.from ? pulse : undefined
      return { key, edge, core, burst }
    })
    return {
      i,
      regular,
      link,
      step: returns[i],
      head: head && { ...head, edge: boundary(e, i, head.key) },
      turn: turn && { ...turn, edge: boundary(e, i, turn.origin) },
      contact: choices.length || turn ? limit(i) : undefined,
      absence: absence(e, i),
      release: release(e, i),
    }
  }
}

export type Frame = ReturnType<ReturnType<typeof frames>>
export type Offer = (key: number, start: Start) => void

export function emission(e: Evidence, i: number, key: number) {
  const observed = e.scores[i * keys + key - lowestKey]!
  return observed + reinforcement(e.bursts[i], i, key, observed)
}

const empty: Path = { value: -Infinity, last: undefined }

// 每个前沿单独保存活动音、休止和回溯历史。只有整首的起点允许从零分休止进入。
// 离线对照可从已有前驱分支，不能在乐句中间凭空生成一个新起点。
export function frontier(
  e: Evidence,
  duration: number,
  seed: 'initial' | 'branch',
  maxGap?: number,
  mode: TransferMode = 'prefix',
) {
  const active = new Map<number, Active>()
  let rest: Path = seed === 'initial' ? { value: 0, last: undefined } : empty
  let paths: Path[] = []
  let ending: Path | undefined
  const history: Path[][] = [paths]
  const stops: Path[] = []

  function enter(key: number, start: Start) {
    if (start.value === -Infinity) return
    let s = active.get(key)
    if (!s) {
      s = { sum: 0, recent: [] }
      if (mode === 'joint') s.transfer = {}
      active.set(key, s)
    }
    start.value -= s.sum
    s.recent.push(start)
  }

  // 先枚举起音，再累计本帧。传给两个前沿的同一起音必须分别复制后再写入。
  function offer(frame: Frame, add: Offer) {
    const { i, contact, regular, step, link, head, turn } = frame
    let from = contact === undefined ? paths : contacts(e, history, i, contact)
    if (maxGap !== undefined) from = from.filter((p) => i - p.last!.end <= maxGap)
    for (const { key, edge, core, burst } of regular) {
      const start = begin(from, rest, key, i, edge, step, e.transition)
      if (core) start.core = core
      if (burst) start.burst = burst
      add(key, start)
      if (link?.to === key) {
        const next =
          mode === 'joint'
            ? jointTransfer(active.get(link.from), paths, link, i, edge, duration)
            : crossing(paths, link, i, edge)
        if (next) add(key, next)
      }
    }
    if (head) {
      // 字头本身解释了短时间的弱基频，不能同时延长前一音。
      const start = begin(paths, rest, head.key, i, head.edge, undefined, e.transition)
      start.value += head.credit
      start.until = head.until
      start.leadIn = head.span
      add(head.key, start)
    }
    if (turn) {
      const start = begin(from, rest, turn.key, i, turn.edge, undefined, e.transition)
      if (!turn.connected || (start.previous?.end === i && start.previous.key !== turn.key)) {
        start.value += turn.credit
        start.until = turn.until
        start.landing = turn.landing
        add(turn.key, start)
      }
    }
  }

  function advance(frame: Frame) {
    const { i } = frame
    if (maxGap === undefined) rest = pause(paths, rest, frame.absence, ending)
    else {
      // 不能让一个较早的高分休止永久挡住仍可连接的较晚收声。
      stops.push(pause(paths, empty, frame.absence, ending))
      if (stops.length > maxGap) stops.shift()
      rest = stops.reduce((best, p) => (p.value > best.value ? p : best), empty)
    }
    ending = endingAt(frame.release, history, i)
    paths = []
    for (const [key, s] of active) {
      s.sum += emission(e, i, key)
      const p = close(s, key, i + 1, duration)
      if (p) paths.push(p)
      if (!s.recent.length && (!p || p.value < rest.value - 12)) active.delete(key)
    }
    history.push(paths)
    if (history.length > horizon + 1) history.shift()
  }
  function finish() {
    const best = pause(paths, rest, 0, ending)
    const notes: Note[] = []
    for (let last = best.last; last; last = last.start.previous) notes.push(last)
    return { notes: notes.reverse(), value: best.value }
  }
  return { enter, offer, advance, finish }
}

export function decode(
  e: Evidence,
  duration: number,
  signal?: AbortSignal,
  mode: TransferMode = 'prefix',
) {
  const frame = frames(e, signal)
  const path = frontier(e, duration, 'initial', undefined, mode)
  for (let i = 0; i < e.proposals.length; i++) {
    const at = frame(i)
    path.offer(at, path.enter)
    path.advance(at)
  }
  return path.finish().notes
}
