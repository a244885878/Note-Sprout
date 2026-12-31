import { sharedOnset } from './rapid/register.ts'
import { fadingTail, oneTone } from './rapid/continuity.ts'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { heldVowel, newSyllable } from './articulation.ts'
import { frame, pitchFrame as tick, type Voice } from '../analysis/frames.ts'
import { position } from '../analysis/focus.ts'

type Note = Phrasing[number]

// 合唱时单条基频会在两个同时响着的声部之间来回切。先在前一字
// 建立主唱参照，再看两路在交界处是否一直并存。只有尾音的混响不算。
function overlap(v: Voice, prev: Note, curr: Note) {
  const map = v.polyphony
  const [a, b, key] = curr
  const [l, , old] = prev
  if (
    !map ||
    Math.abs(key - old) < 2 ||
    Math.abs(key - old) >= 12 ||
    a - l > 440 ||
    b - a > 420 ||
    Math.min(a - l, b - a) < 75 ||
    v.articulation?.[Math.round(a / 20)] === newSyllable ||
    v.attack(l).on < 0.35
  )
    return
  // 两个音分别有明确字头和稳定基频，前音即使保持共鸣也不能吃掉后音。
  if (
    v.struck(a, key) &&
    (v.center(a, b, key).near >= 35 || v.articulation?.[Math.round(a / 20)] !== heldVowel)
  )
    return
  const { on, off, dip } = v.attack(a)
  if (on >= 0.32 || off >= 0.4 || dip >= 4 || v.interrupted(prev[1] - 8, a + 8)) return
  if (v.peak(a - 35, a + 35, 2) < 0.68) return
  const start = tick(l),
    split = tick(a),
    stop = Math.min(tick(b), map.length / 176)
  let after = 0,
    before = 0,
    total = 0,
    other = 0,
    early = 0,
    first = 0
  for (let j = start; j < stop; j++) {
    const x = map[j * 88 + old - 21]! / 255,
      y = map[j * 88 + key - 21]! / 255
    if (Math.min(x, y) >= 0.32) {
      if (j < split) before++
      else after++
    }
    total += x
    other += y
    if (j < split) {
      early += y
      first += x
    }
  }
  if (
    before >= 0.72 * (split - start) &&
    early >= 0.45 * (split - start) &&
    other - early >= 0.36 * (stop - split) &&
    v.center(l, a, old).near < 20 &&
    sharedOnset(v, prev, curr)
  )
    return key
  if (after < 5 || after < 0.35 * (stop - split)) return
  if (before < 4 && after < 0.7 * (stop - split)) return
  if (Math.min(total, other) < 0.34 * (stop - start)) return
  // 后一个音从字头就存在且持续占优时保留它。否则跟住先起声的声部。
  const later =
    early >= 0.4 * (split - start) &&
    early > first + 0.1 * (split - start) &&
    other > total + 0.1 * (stop - start)
  const keep = later ? key : old
  const lost = later ? prev : curr
  // 无中央声部可核对时，若两个单音高模型支持被合并的音，
  // 保留声部在同段也必须明显占优。两者接近时保留原谱。
  if (!v.direct && v.center(lost[0], lost[1], lost[2]).near >= 35) {
    const advantage = later
      ? (early - first) / (split - start)
      : (total - first - (other - early)) / (stop - split)
    if (advantage < 0.08) return
  }
  // 两路单音高都连续唱稳在另一个音上时，保留的声部必须在同一段
  // 仍然清楚可闻。相邻元音只在交界处交叠，不能凭平均值合并。
  let opposed = 0
  for (let i = frame(lost[0]); i < frame(lost[1]); i++) {
    const offset = Math.min(map.length / 176 - 1, tick(i * 5)) * 88
    if (
      v.confidence[i]! >= 0.5 &&
      Math.abs(v.pitch[i]! - lost[2]) < 0.65 &&
      map[offset + keep - 21]! < Math.max(0.4 * 255, map[offset + lost[2] - 21]! * 0.8)
    ) {
      opposed += 5
      if (opposed >= 35) return
    } else opposed = 0
  }
  return keep
}

// 把一次持续发声和经过的音高分开。原声唱到这个键并停稳，哪怕
// 只有很短的平台，也可能是独立的装饰音。不能按时值或音程一刀切。
function passing(v: Voice, left: Note, note: Note, right: Note) {
  const [a, b, key] = note
  const before = left[2],
    after = right[2]
  if (b - a > 190 || right[0] - b > 25 || key === after) return false
  if (v.center(right[0], Math.min(right[1], right[0] + 180), after).near < 55) return false
  let seen = 0,
    steady = 0,
    run = 0,
    support = 0,
    linked = 0
  const first = frame(a),
    last = frame(b)
  for (let i = first; i < last; ++i) {
    const f = v.pitch[i]!
    if (f) seen += 5
    if (Math.abs(f - before) < 0.85) linked += 5
    if (v.confidence[i]! >= 0.5 && Math.abs(f - key) < 0.65) {
      support += 5
      const delta = Math.abs((v.pitch[i + 2] ?? 0) - (v.pitch[i - 2] ?? 0))
      run = delta < 0.4 ? run + 5 : 0
      steady = Math.max(steady, run)
    } else run = 0
  }
  if (seen < 0.8 * (b - a) || steady >= 25 || support >= Math.min(60, 0.65 * (b - a))) return false
  const direct = v.direct && position(v.direct, a, b, key)
  if (direct && (direct.loss > 8 || direct.fit >= 65)) return false
  // 掠过两端之间的键，或短暂偏离后又回到了前音。
  return (before - key) * (after - key) < 0 || linked >= 0.35 * (b - a)
}

function continues(v: Voice, prev: Note, note: Note, next: Note) {
  const [a, b, key] = note
  if (a - prev[1] > 15 || a - prev[0] > 300 || v.interrupted(prev[1], a)) return false
  const { on, dip } = v.attack(a)
  if (on >= 0.22 || dip >= 4 || v.articulation?.[Math.round(a / 20)] === newSyllable) return false
  // 边界两侧必须是同一次持续的元音。短静音、辅音、声道冲突和
  // 前一音本身站不住的情况都保留原谱。
  for (let i = Math.round(a / 20) - 1; i <= Math.round(a / 20) + 1; ++i)
    if ((v.syllables[i * 3 + 2] ?? 0) < 0.75) return false
  const start = Math.max(prev[0], a - 135)
  const lead = v.center(start, a, prev[2])
  if (lead.near < 70 || v.struck(a, key)) return false
  if (prev[2] !== key) return passing(v, prev, note, next)
  if (a - prev[0] < 110 || b - a < 95 || on > 0.13 || v.attack(prev[0]).on < 0.4) return false
  // 只有明确的持续元音，或起音模型把即将收声的字尾当成下一字，才允许合并。
  if (v.articulation?.[Math.round(a / 20)] !== heldVowel && v.peak(a + 20, a + 85, 1) < 0.5)
    return false
  const end = Math.min(b, a + 125)
  const trail = v.center(a, end, key)
  if (trail.near < 65 || Math.abs(lead.median - trail.median) > 0.46) return false
  if (v.direct && position(v.direct, a - 48, a + 48, key).fit < 64) return false
  return true
}

// 清辅音有能量但没有可持续的音高。只有元音、基频和逐键检测都
// 已经收住，且下一字确实重新发声，才给自然制音留出时间。
function releaseBefore(v: Voice, note: Note, next: Note) {
  const [a, b, key] = note
  const map = v.polyphony
  if (!map || next[0] - b > 45 || b - a < 145 || v.attack(next[0]).on < 0.36) return b
  const high = v.range(Math.max(a, b - 310), b).high
  let stop = frame(b)
  const first = frame(Math.max(a + 85, b - 175))
  const closed = (i: number) => {
    const detector = map[tick(i * 5) * 88 + key - 21] ?? 0
    return (
      v.confidence[i]! < 0.34 &&
      Math.abs(v.pitch[i]! - key) >= 0.75 &&
      detector < 0.4 * 255 &&
      v.syllables[Math.round(i / 4) * 3 + 2]! < 0.42
    )
  }
  while (stop > first && stop > frame(b - 35) && !closed(stop - 1)) --stop
  let start = stop
  while (start > first && closed(start - 1)) --start
  if (stop - start < 9) return b
  const at = start * 5
  if (v.direct) {
    const lead = position(v.direct, at, stop * 5, key)
    if (lead.fit >= 32 && lead.loss < 8) return b
  }
  if (v.peak(at - 85, at + 40, 1) < 0.48 || v.center(Math.max(a, at - 150), at, key).near < 55)
    return b
  let dim = 0
  for (let i = start; i < stop; ++i) if (v.level[i]! <= high - 11) dim++
  if (dim < Math.max(7, (stop - start) * 0.62)) return b
  // 检测窗可能碰到下一字头，但前音再次唱稳时不能截掉收尾。
  if (v.center(stop * 5, b, key).near >= 20) return b
  return Math.min(b, at + 10)
}

// 在查找再起声前先消除和声之间的错误跳转，避免用和声交界截短主唱。
export function resolveVoices(v: Voice, notes: Phrasing) {
  const out: Phrasing = []
  for (const note of notes) {
    const prev = out.at(-1)
    if (prev && fadingTail(v, prev, note)) continue
    const simultaneous = prev && note[0] - prev[1] <= 12 ? overlap(v, prev, note) : undefined
    if (prev && simultaneous !== undefined) {
      if (simultaneous === note[2]) prev[3] = note[3]
      prev[2] = simultaneous
      prev[1] = note[1]
    } else out.push(note)
  }
  return out
}

export function vocalRuns(v: Voice, notes: Phrasing) {
  const out: Phrasing = []
  for (const [i, note] of notes.entries()) {
    const prev = out.at(-1),
      next = notes[i + 1]
    if (prev && (oneTone(v, prev, note) || (next && continues(v, prev, note, next))))
      prev[1] = note[1]
    else out.push(note)
  }
  for (let i = 1; i < out.length; ++i) {
    const note = out[i - 1]!
    note[1] = releaseBefore(v, note, out[i]!)
  }
  return out
}
