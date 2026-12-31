import type { Phrasing } from '../../../../src/library/score/phrasing'
import { renewed } from './rapid/continuity.ts'
import { heldVowel } from './articulation.ts'
import { verifiedKey } from './lead.ts'
import { position } from '../analysis/focus.ts'
import { frame, pauseEdges, silentLevel, type Voice } from '../analysis/frames.ts'

// 初稿在持续元音中留下的小空隙不一定是重新发音。要求交界处
// 的音量、基频和发音都连续，保留短音、实际换气和中央声部冲突。
function sameVowel(v: Voice, prev: Phrasing[number], curr: Phrasing[number]) {
  const [a, b, key] = curr
  const i = Math.round(a / 20)
  if (
    v.articulation?.[i] !== heldVowel ||
    prev[2] !== key ||
    renewed(v, a, key) ||
    a - prev[1] > 20 ||
    Math.min(prev[1] - prev[0], b - a) < 120
  )
    return false
  const { on, off, dip } = v.attack(a)
  if (on >= 0.32 || off >= 0.46 || dip >= 4 || v.interrupted(prev[1], a)) return false
  const power = v.range(a - 40, a + 40)
  if (power.low < Math.max(power.high - 4, v.floor + 6)) return false
  for (let k = i - 2; k <= i + 2; k++) if (v.syllables[k * 3 + 2]! < 0.75) return false
  for (let k = frame(a - 35); k <= frame(a + 35); k++)
    if (v.confidence[k]! < 0.5 || Math.abs(v.pitch[k]! - key) > 1.25) return false
  if (v.direct && position(v.direct, a - 48, a + 48, key).fit < 64) return false
  // 同一个元音也会换音高。保留整个音中已经唱稳的目标，
  // 避免只看交界附近，把稍后才落稳的换音提前合掉。
  const left = v.center(prev[0], prev[1], key),
    right = v.center(a, b, key)
  return (
    left.near >= Math.max(80, (prev[1] - prev[0]) * 0.5) &&
    right.near >= Math.max(80, (b - a) * 0.5) &&
    Math.max(Math.abs(left.median - key), Math.abs(right.median - key)) < 0.65 &&
    Math.abs(left.median - right.median) <= 0.7
  )
}

// 在匹配新起声之前撤销伪分界，否则它会占住附近的真实字头。
export function joinVowels(v: Voice, notes: Phrasing) {
  const out: Phrasing = []
  for (const [i, note] of notes.entries()) {
    const previous = notes[i - 1]
    // 只核对原稿分界两侧，不重复分析已接上的前几十个音。
    if (previous && sameVowel(v, previous, note)) out[out.length - 1]![1] = note[1]
    else out.push(note)
  }
  return out
}

// 对齐时保留了两键之间的整毫秒间隔。若两侧以及间隔里都持续有
// 同一个元音，只把上一音延至下一起声，不删除下一次落键，不越过气口。
export function sustain(v: Voice, notes: Phrasing) {
  for (let i = 1; i < notes.length; i++) {
    const n = notes[i]!,
      prev = notes[i - 1]!
    const gap = n[0] - prev[1]
    if (gap < 1 || gap > 65) continue
    const a = prev[1] - 20,
      b = n[0] + 10
    const level = v.range(a, b)
    if (level.low < Math.max(v.floor + 4, level.high - 8)) continue
    let fit = 0
    for (let k = frame(a); k < frame(b); k++)
      if (v.confidence[k]! >= 0.55 && Math.abs(v.pitch[k]! - prev[2]) < 0.65) fit++
    if (fit >= 0.85 * (frame(b) - frame(a)) && !v.interrupted(prev[1], n[0])) prev[1] = n[0]
  }
}

export function inserted(v: Voice, start: number, end: number, key: number): Phrasing[number] {
  const high = v.range(start, end).high
  const velocity = Math.round(19 + 167 * 10 ** ((high - 3) / 40))
  return [start, end, key, Math.max(25, Math.min(112, velocity))]
}

// 低声区的同音重起有时没有起声峰。只接受原始波形已接近数字
// 静音的完整间隙，且两端在同一键上持续唱稳。气声、渐弱、短掉帧、
// 尾音回声或单独的基频中断均不新建落键。
export function restarts(v: Voice, notes: Phrasing) {
  function supported(from: number, to: number, key: number) {
    const part = v.center(from, to, key)
    const main = v.direct && position(v.direct, from, to, key, 0.5)
    return (
      (v.canRetune || v.agrees(from, to, key, 60)) &&
      part.near >= 75 &&
      part.near >= 0.7 * part.clear &&
      part.high >= v.floor + 10 &&
      (!main || (main.loss <= 9 && main.fit >= Math.max(64, 0.7 * main.voiced)))
    )
  }
  for (let i = 0; i < notes.length; i++) {
    const n = notes[i]!
    const [a, b, key] = n
    const last = frame(b - 120)
    for (let j = frame(a + 120); j < last; ++j) {
      if (v.level[j]! >= silentLevel) continue
      const start = j
      while (j + 1 < last && v.level[j + 1]! < silentLevel) ++j
      if (j - start < 4) continue
      const { end, resume: at } = pauseEdges(start, j)
      if (end - a < 145 || b - at < 145 || at - end > 600) continue
      const left = v.range(end - 65, end).high,
        right = v.range(at, at + 65).high
      if (Math.min(left, right) < v.floor + 10 || right < left - 12) continue
      const both = (k: number) =>
        supported(Math.max(a, end - 190), end, k) && supported(at, Math.min(b, at + 190), k)
      let match = key
      // 边界两侧已确认是当前键时，不重复扫描后面整条长音。
      if (!both(key)) {
        if (!v.canRetune) continue
        match = verifiedKey(v, a, end, key)
        if (match === key || !both(match) || verifiedKey(v, at, b, key) !== match) continue
      }
      n[1] = end
      n[2] = match
      notes.splice(i + 1, 0, inserted(v, at, b, match))
      break
    }
  }
}

// 连唱时没有新的辅音。两边各有一段唱稳的音高且交接很快，说明
// 初稿吞掉了换音。缓慢滑音、短颤动、衰减尾音以及声部冲突不拆开。
export function steps(v: Voice, notes: Phrasing) {
  function plateau(at: number, direction: number, key: number, semitone: boolean) {
    let stable = 0
    // 半音更容易和颤音混淆。要求近端快速跨过中线，远端各自保持近 160 ms。
    const limit = semitone ? 38 : 27
    const tolerance = semitone ? 0.2 : 0.41
    for (let j = 4; j <= limit; ++j) {
      const p = at + j * direction
      if (v.confidence[p]! >= 0.55 && Math.abs(v.pitch[p]! - key) <= tolerance) stable++
    }
    return stable >= (semitone ? 32 : 21)
  }
  for (let i = 0; i < notes.length; ++i) {
    const n = notes[i]!
    const [a, b, old] = n
    if (b - a < 310) continue
    for (let t = frame(a + 150); t < frame(b - 150); ++t) {
      const low = Math.round(v.pitch[t - 12]!),
        high = Math.round(v.pitch[t + 12]!)
      const step = Math.abs(high - low)
      if (!step || step > 7 || (low !== old && high !== old) || !low || !high) continue
      if (step === 1 && (t * 5 - a < 200 || b - t * 5 < 200)) continue
      if (!plateau(t, -1, low, step === 1) || !plateau(t, 1, high, step === 1)) continue
      let mid = -1
      for (let d = t - 4; d <= t + 7; d++) {
        const f = v.pitch[d]!
        if (v.confidence[d]! > 0.45 && Math.abs(f - high) < Math.abs(f - low)) {
          mid = d
          break
        }
      }
      if (mid < 0) continue
      if (
        step === 1 &&
        (Math.abs(v.pitch[mid - 5]! - low) > 0.22 || Math.abs(v.pitch[mid + 5]! - high) > 0.22)
      )
        continue
      const at = mid * 5
      const l = v.range(at - 130, at - 15),
        r = v.range(at + 15, at + 130)
      if (v.range(at - 25, at + 25).low < v.floor) continue
      if (r.high < Math.max(v.floor + 9, l.high - 9) || l.high < v.floor + 8) continue
      if (
        v.direct &&
        (position(v.direct, at - 135, at, low).fit < 80 ||
          position(v.direct, at, at + 135, high).fit < 80)
      )
        continue
      if (
        v.center(a, at, low).near < (at - a) * 0.58 ||
        v.center(at, b, high).near < Math.min(160, (b - at) * 0.58)
      )
        continue
      n[1] = at
      n[2] = low
      notes.splice(i + 1, 0, inserted(v, at, b, high))
      break
    }
  }
}
