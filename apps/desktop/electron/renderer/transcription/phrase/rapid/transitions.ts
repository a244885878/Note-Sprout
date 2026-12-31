import type { Phrasing } from '../../../../../src/library/score/phrasing'
import { frame, keyLevels, type Voice } from '../../analysis/frames.ts'
import { position } from '../../analysis/focus.ts'
import { inserted } from '../connections.ts'
import { newSyllable } from '../articulation.ts'

type Hold = { start: number; end: number; key: number; voiced: number }

// 先找两路基频连续唱稳的部分。允许测量窗偶尔掉帧，短暂经过的键
// 不能作为换音的依据，字头和收尾都不强制吸附到节拍格上。
function holds(v: Voice) {
  const found: Hold[] = []
  let last: Hold | undefined
  for (let i = 0; i < v.pitch.length; i++) {
    const p = v.pitch[i]!,
      key = Math.round(p)
    if (v.confidence[i]! < 0.5 || Math.abs(p - key) > 0.47 || v.level[i]! < v.floor + 5) continue
    const t = i * 5
    if (last && key === last.key && t - last.end <= 10) {
      last.end = t + 5
      last.voiced += 5
    } else {
      last = { start: t, end: t + 5, key, voiced: 5 }
    }
    if (last.voiced === 40) found.push(last)
  }
  return found
}

// 两个键在转折前后要真正交接。和声一直压在主唱后面，或者
// 中央人声没有一同换键时，保留现有的谱。
function supports(v: Voice, a: number, b: number, key: number, other: number, strict: boolean) {
  const { own, extra } = keyLevels(v.polyphony!, a, b, key, other)
  if (own < (strict ? 0.36 : 0.22) || own - extra < (strict ? 0.16 : 0.05)) return false
  // 整首歌的清晰度不足以证明此处真的有第二个音，拆音要在
  // 两段驻留各自的局部窗口内找到相互印证的连续基频。
  if (strict && !v.agrees(a, b, key, 35)) return false
  if (v.direct) {
    const voice = position(v.direct, a, b, key, 0.5)
    if (voice.loss > 8 || voice.fit < (b - a) * (strict ? 0.55 : 0.35)) return false
  }
  return true
}

type Turn = { left: Hold; right: Hold; at: number; alignOnly: boolean }

export function transitions(v: Voice) {
  const out: Turn[] = []
  if (!v.polyphony) return out
  const stable = holds(v)
  for (let i = 1; i < stable.length; i++) {
    const left = stable[i - 1]!,
      right = stable[i]!
    const delta = Math.abs(left.key - right.key)
    if (
      !delta ||
      delta >= 12 ||
      right.start - left.end > 55 ||
      v.interrupted(left.end, right.start)
    )
      continue
    const at = Math.round((left.end + right.start) / 10) * 5
    // 半音滑入和远距离跳进最容易和颤音、声部切换混淆。
    // 只对齐谱中已有的交接，并要求中点前后都已靠近相应音高。
    const alignOnly = delta === 1 || delta > 7
    if (alignOnly) {
      const near = (t: number, key: number) =>
        v.confidence[frame(t)]! >= 0.5 && Math.abs(v.pitch[frame(t)]! - key) < 0.24
      if (
        Math.min(left.voiced, right.voiced) < 50 ||
        !near(at - 20, left.key) ||
        !near(at + 20, right.key)
      )
        continue
    }
    out.push({ left, right, at, alignOnly })
  }
  return out
}

// 字头属于局部峰所在的那颗音，不把相邻起声的上升沿和下降沿也算作字头。
function onset(v: Voice, start: number, end: number) {
  let peak = 0
  const frames = v.syllables
  for (
    let i = Math.max(0, Math.ceil(start / 20)) * 3;
    i < frames.length && i <= Math.floor(end / 20) * 3;
    i += 3
  ) {
    const p = frames[i]!
    if (p > (frames[i - 3] ?? 0) && p >= (frames[i + 3] ?? 0)) peak = Math.max(peak, p)
  }
  return peak
}

// 两个检索窗按距离划分音节帧，正好在中点的帧优先给原字头。
// 移动交界时，不能把附近另一字的起声或下降沿当成自己的新证据。
function anchored(v: Voice, key: number, old: number, at: number, prior: number, after: number) {
  const middle = (old + at) / 2
  const start = Math.max(old - 50, (prior + old) / 2)
  const stop = Math.min(old + 65, (old + after) / 2)
  const original = at < old ? onset(v, middle, stop) : onset(v, start, middle)
  if (original <= 0.4) return false
  const { dip } = v.attack(old)
  if (dip >= 5) return true
  // 平滑连唱时音节模型有时迟一两帧。只在逐键起音明确支持
  // 转折、原位置也没有换字证据时，才让较弱的音节峰让位。
  const struck = v.struck(old, key, true)
  if (
    original < 0.65 &&
    dip < 3 &&
    v.articulation?.[Math.round(old / 20)] !== newSyllable &&
    !struck &&
    v.struck(at, key, true)
  )
    return false
  const shifted =
    at < old
      ? onset(v, Math.max((prior + at) / 2, at - 50), Math.ceil(middle) - 1)
      : onset(v, Math.floor(middle) + 1, Math.min((at + after) / 2, at + 65))
  return original > 0.52 && (shifted < 0.35 || (original >= shifted && struck))
}

// 先按已有键位寻找成对的换音。整串交界一起校正后再决定中间音
// 是否太短，避免前后都偏晚时先把中间音纠成下一键。
export function alignTransitions(v: Voice, notes: Phrasing, turns: Turn[]) {
  const proposed = new Map<number, number>()
  let j = 1
  for (const { left, right, at, alignOnly } of turns) {
    while (j < notes.length && notes[j]![0] < at - 75) j++
    for (let i = j; i < notes.length && notes[i]![0] <= at + 75; i++) {
      const prev = notes[i - 1]!,
        next = notes[i]!
      if (prev[2] !== left.key || next[2] !== right.key || next[0] - prev[1] > 18) continue
      if (v.interrupted(Math.min(prev[1], at), Math.max(next[0], at))) continue
      const known = proposed.get(i)
      if (known !== undefined && Math.abs(known - next[0]) <= Math.abs(at - next[0])) continue
      if (
        !supports(
          v,
          Math.max(left.start, left.end - 110),
          left.end,
          left.key,
          right.key,
          alignOnly,
        ) ||
        !supports(
          v,
          right.start,
          Math.min(right.end, right.start + 110),
          right.key,
          left.key,
          alignOnly,
        )
      )
        continue
      proposed.set(i, at)
      break
    }
  }
  for (const [i, at] of proposed) {
    const [old, end, key] = notes[i]!
    const prior = proposed.get(i - 1) ?? notes[i - 1]![0]
    const after = proposed.get(i + 1) ?? notes[i + 1]?.[0] ?? end + 130
    if (old === at || anchored(v, key, old, at, prior, after)) proposed.delete(i)
  }
  // 小于一帧的偏差通常沿用原谱。仅在移动相邻交界会挤掉
  // 一颗完整快音时，才把另一侧已经证实的小偏差一起校正。
  const large = (i: number) => proposed.has(i) && Math.abs(proposed.get(i)! - notes[i]![0]) >= 20
  for (const [i, at] of proposed) {
    if (large(i)) continue
    const [old] = notes[i]!
    if (large(i - 1) && old - proposed.get(i - 1)! < 75 && at > old) continue
    if (large(i + 1) && proposed.get(i + 1)! - old < 75 && at < old) continue
    proposed.delete(i)
  }
  if (!proposed.size) return notes
  const out: Phrasing = notes.map((n) => [...n])
  // 交界有冲突时保留这一组原落点，不能产生重叠或把短音压扁。
  for (let i = 1; i < notes.length;) {
    if (!proposed.has(i)) {
      i++
      continue
    }
    const first = i
    let start = notes[i - 1]![0],
      valid = true
    while (proposed.has(i)) {
      const at = proposed.get(i)!
      if (at - start < 75) valid = false
      start = at
      i++
    }
    if (!valid || notes[i - 1]![1] - start < 75) continue
    for (let k = first; k < i; k++) out[k - 1]![1] = out[k]![0] = proposed.get(k)!
  }
  return out
}

// 两个滑入段挤在一起时，快音唱稳的部分可能只剩四五十毫秒。
// 用 WORLD 的原始轨迹找越过音程中线的时刻。中断、倒退和多次穿越
// 都不插值。逐键起声和中央声部须各自支持这个短音。
function quickCrossing(v: Voice, left: Hold, right: Hold, start: number, end: number) {
  const from = Math.max(left.start, start)
  const to = Math.min(right.end, end)
  if (!v.direct || right.start - left.end > 30 || Math.min(left.voiced, right.voiced) < 45) return
  const span = (right.key - left.key) * 100
  const at = (i: number) => (v.world[i]! - left.key * 100) / span
  let center: number | undefined
  for (let i = frame(left.end); i <= frame(right.start); i++) {
    if (!v.world[i - 1] || !v.world[i]) return
    const x = at(i - 1),
      y = at(i)
    if (x < -0.2 || y > 1.2 || y < x - 0.04) return
    if (x < 0.5 && y >= 0.5) {
      if (center !== undefined || y - x < 0.08) return
      center = Math.round(5 * (i - 1 + (0.5 - x) / (y - x)))
    }
  }
  if (
    center === undefined ||
    Math.min(center - start, end - center) > 105 ||
    !v.struck(center, right.key)
  )
    return
  if (left.end - from < (center - start) * 0.5 || to - right.start < (end - center) * 0.5) return
  if (!v.agrees(from, left.end, left.key, 40) || !v.agrees(right.start, to, right.key, 40)) return
  return center
}

// 只有转折两侧分别唱稳且逐键证据也交接时才在一颗音内部补键。
export function recoverTransitions(v: Voice, notes: Phrasing, turns: Turn[]) {
  let j = 0
  for (const { left, right, at: middle, alignOnly } of turns) {
    if (alignOnly) continue
    while (j < notes.length && notes[j]![0] < middle) j++
    const prev = notes[j - 1],
      next = notes[j]
    if (!prev) continue
    const [start, end, key] = prev
    if (end - start > 480 || right.start - left.end > 35) continue
    if (left.key !== key && right.key !== key) continue
    const narrow =
      Math.min(left.voiced, right.voiced) < 60 || Math.min(middle - start, end - middle) < 75
    const at = narrow ? quickCrossing(v, left, right, start, end) : middle
    if (at === undefined || at - start < 75 || end - at < 75 || (next && next[0] - at < 75))
      continue
    if (left.start - start > 50 || end - right.end > 50) continue
    const prior = notes[j - 2]
    if (prior && prior[2] === left.key && start - prior[1] < 40) continue
    if (next && next[2] === right.key && next[0] - end < 40) continue
    const a = Math.max(start, left.start, left.end - 110)
    const b = Math.min(end, right.end, right.start + 110)
    if (
      !supports(v, a, left.end, left.key, right.key, true) ||
      !supports(v, right.start, b, right.key, left.key, true)
    )
      continue
    const added = inserted(v, at, end, right.key)
    if (key !== left.key) {
      added[3] = prev[3]
      prev[3] = inserted(v, start, at, left.key)[3]
    }
    prev[2] = left.key
    prev[1] = at
    notes.splice(j, 0, added)
  }
}
