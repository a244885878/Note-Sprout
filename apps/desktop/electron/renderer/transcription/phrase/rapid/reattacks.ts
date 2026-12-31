import type { Phrasing } from '../../../../../src/library/score/phrasing'
import { frame, pitchFrame, type Voice } from '../../analysis/frames.ts'
import { position } from '../../analysis/focus.ts'
import { inserted } from '../connections.ts'
import { heldVowel, newSyllable } from '../articulation.ts'

// 两侧先分别确认是同一个键。换键的滑音、尾声的混响或边缘
// 声部突然变响时，不能把中间的一次低谷解释成同键连唱。
function sung(v: Voice, a: number, b: number, key: number, closed = false) {
  const note = v.center(a, b, key)
  const main = v.direct && position(v.direct, a, b, key, 0.5)
  if (main && (main.fit < Math.max(48, (b - a) * 0.48) || main.loss > 8)) return false
  if (note.near < Math.max(50, (b - a) * 0.55) || Math.abs(note.median - key) > 0.53) {
    // 混合人声跑到另一八度时，只给已确认的闭合和独立强击
    // 使用中央人声、原声周期及 WORLD 共同支持的同键。
    if (!closed || !main || main.fit < (b - a) * 0.65 || v.periodFit(a, b, key) < 0.7) return false
    let confirmed = 0
    for (let j = frame(a); j < frame(b); j++)
      if (Math.abs(v.world[j]! / 100 - key) < 0.68) confirmed += 5
    if (confirmed < Math.max(50, (b - a) * 0.65)) return false
  }
  const first = pitchFrame(a),
    last = pitchFrame(b)
  let sound = 0
  for (let k = first; k < last; k++) sound += v.polyphony![k * 88 + key - 21] ?? 0
  const strength = sound / (255 * Math.max(1, last - first))
  // 短音的逐键持续值会被前后两键稀释。此时额外检查中央人声，
  // 两条基频也要在连续多个周期内吻合，不能凭一次起声峰补音。
  return (
    strength >= 0.33 ||
    (strength >= 0.2 &&
      main &&
      main.fit >= (b - a) * 0.75 &&
      note.share >= 0.82 &&
      v.agrees(a, b, key, 40))
  )
}

// 25 ms 的检测窗几乎盖住了整个闭合时，仍能从逐键激活中看到
// 单独的下一击。较浅的低谷还须同时有收声、字头和元音变化。
export function rapidRestarts(v: Voice, notes: Phrasing) {
  if (!v.polyphony) return
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]!
    const [a, b, key] = note
    for (let j = frame(a + 75); j <= frame(b - 75); ++j) {
      const t = j * 5,
        level = v.level[j]!
      if (level > v.level[j - 1]! || level >= v.level[j + 1]!) continue
      const left = Math.max(a, t - 120),
        right = Math.min(b, t + 130)
      const before = v.range(left, t - 20).high,
        after = v.range(t + 20, right).high
      const dip = Math.min(before, after) - level
      if (Math.min(before, after) < v.floor + 8 || after < before - 10) continue
      // 12 至 25 ms 的闭合可能没有明显的均方低谷，仍需在逐键
      // 强击、收声和新字头同时出现时检查小窗。
      const brief =
        dip >= 1.5 && v.peak(t - 15, t + 45) >= 0.48 && v.peak(t - 50, t + 20, 1) >= 0.48
      if (dip < 5.5 && !brief) continue
      let at = t
      while (at < t + 70 && v.level[frame(at)]! < after - 4) at += 5
      if (at - t >= 70 || !v.struck(at, key)) continue
      const quiet = level < v.floor && dip > 20
      let gap = quiet || brief ? v.closure(t, Math.min(before, after)) : undefined
      // 混响填住底噪时，回看两侧的陡降和陡升。仍需在恢复处
      // 找到该键的强击，且与原先的起声估计落在同一短窗内。
      const valley = dip >= 8 ? v.envelope(t, Math.min(before, after), key) : undefined
      if (valley?.smooth || (!gap && v.carriesVowel(dip, at, key, valley))) continue
      if (!gap && valley?.closes && Math.abs(valley.resume - at) < 30) gap = valley
      // 小窗中心按整毫秒移动，两端合计允许 1 ms 量化误差。
      if (gap && gap.resume - gap.end >= 11 && v.struck(gap.resume, key, true)) at = gap.resume
      else gap = undefined
      const closed = !!gap || (quiet && v.struck(at, key, true))
      if (!closed && dip < 5.5) continue
      if (at - a < 95 || b - at < 75) continue
      if (
        !closed &&
        (v.peak(at - 20, Math.min(b - 40, at + 65)) < 0.48 ||
          v.peak(t - 50, at + 25, 1) < 0.48 ||
          v.continuousTone(at, key))
      )
        continue
      // 一个宽的起声簇还在延续，紧接着就落稳到另一键时，
      // 优先保留明确的换键，不能把同一次起声也分给前一音。
      const next = notes[i + 1]
      if (!closed) {
        const strike = v.struck(at, key, true)
        const syllable = Math.round(at / 20)
        // 音量平滑下滑再恢复也会降低相邻周期的相关度。明确延续
        // 的元音需要新的发音变化或强再击，不能凭浅谷重复落键。
        if (
          !strike &&
          (!v.direct || (v.articulation?.[syllable] === heldVowel && !v.changes?.[syllable]))
        )
          continue
        if (next && next[2] !== key && next[0] - at <= 140) {
          // 半音相邻的激活带会交叠。只有再次停唱或另有独立字头
          // 才把一次短促的发声拆成同键再起和半音落点两次触键。
          if (
            Math.abs(key - next[2]) === 1 &&
            v.peak(next[0] - 25, next[0] + 45) < 0.42 &&
            !v.interrupted(at + 25, next[0])
          )
            continue
          if (
            v.struck(next[0], next[2], true) &&
            !strike &&
            v.peak((at + next[0]) / 2, next[0] - 20) > 0.2
          )
            continue
        }
      }
      if (!sung(v, left, gap?.end ?? t - 10, key, closed) || !sung(v, at, right, key, closed))
        continue
      let end = at
      if (closed) {
        if (gap && gap.resume === at) end = gap.end
        else {
          end = t
          while (end > t - 75 && v.level[frame(end)]! < before - 5) end -= 5
        }
        if (end - a < 80 || at - end > 65) continue
      }
      note[1] = end
      notes.splice(i + 1, 0, inserted(v, at, b, key))
      break
    }
  }
}

// 连续唱同一音高时，音量低谷可能很浅。寻找一个独立、已回落的
// 逐键峰，不能把一直存在的高激活或者下一键的攻击沿当成新字头。
function separatePeak(map: Uint8Array, at: number, key: number) {
  const start = pitchFrame(at - 15),
    end = pitchFrame(at + 45)
  const value = (j: number) => (map[map.length / 2 + j * 88 + key - 21] ?? 0) / 255
  let peak = start
  for (let i = start + 1; i <= end; i++) if (value(i) > value(peak)) peak = i
  const high = value(peak)
  if (high < 0.65 || high < value(peak - 1) || high < value(peak + 1)) return
  for (const side of [-1, 1]) {
    const low = Math.min(value(peak + 3 * side), value(peak + 4 * side), value(peak + 5 * side))
    if (high - low < 0.4) return
  }
  return { high, ms: Math.round((peak * 256) / 22.05) }
}

// 一侧低谷中 WORLD 短暂失去基频时，要求未丢失的帧无矛盾，
// 中央人声和原声周期也独立支持同一键。两侧都丢失时不推断。
function obscured(v: Voice, a: number, b: number, key: number) {
  if (!v.direct || b - a < 75) return false
  const fit = v.periodFit(a, b, key)
  // 高八度的两个周期也能匹配当前键。缺帧时如果半周期就同样
  // 吻合，不能用它独立证实低八度的同音换字。
  if (fit < 0.78 || v.periodFit(a, b, key + 12) >= Math.max(0.8, fit - 0.06)) return false
  const note = v.center(a, b, key)
  if (note.near < 30 || note.weak < 25 || note.near + note.weak < (b - a) * 0.8) return false
  const lead = position(v.direct, a, b, key, 0.6)
  if (lead.fit < (b - a) * 0.75 || lead.loss > 6) return false
  let active = 0
  for (let i = frame(a); i < frame(b); i++)
    if (v.world[i] && Math.abs(v.world[i]! / 100 - key) > 0.86) return false
  for (let j = pitchFrame(a); j < pitchFrame(b); j++) active += v.polyphony![j * 88 + key - 21]!
  return active >= (pitchFrame(b) - pitchFrame(a)) * 255 * 0.4
}

// 音节和逐键检测的帧长不同。先在一个音节内配对，再回看两侧
// 是否都唱稳在同一键上。另有换键、气口或声部冲突时保留原谱。
export function softRestarts(v: Voice, notes: Phrasing) {
  if (!v.polyphony) return
  for (let i = 0; i < notes.length; i++) {
    const note = notes[i]!
    const [start, end, key] = note
    const next = notes[i + 1]
    for (let j = Math.ceil((start + 110) / 20); j * 20 <= end - 85; j++) {
      const t = j * 20 - 10
      const score = v.syllables[j * 3]!
      if (score < 0.4 || score <= v.syllables[3 * j - 3]! || score < v.syllables[3 * j + 3]!)
        continue
      if (Math.min(t - start, end - t) > 260) continue
      if (next && next[0] - t < 160 && next[2] !== key) continue
      const off = v.peak(t - 100, t + 25, 1)
      if (off < 0.32) continue
      const strike = separatePeak(v.polyphony, t, key)
      // 音节峰与逐键峰之间若有真实停唱，交给闭合检测确定边界。
      if (!strike || v.interrupted(t - 25, Math.max(t + 10, strike.ms))) continue
      const at = Math.round((t + 10 + strike.ms) / 2)
      if (end - at < 75 || (v.struck(start, key, true) && at - start < 105)) continue
      const change = v.articulation?.[j] === newSyllable || v.changes?.[j]
      if (v.fadesThrough(at, key)) continue
      const clear =
        score >= 0.5 && off >= 0.5 && v.changes?.[j] === 1 && v.articulation?.[j] === newSyllable
      if (!change || (!clear && v.continuousTone(at, key) && (strike.high < 0.8 || off < 0.5)))
        continue
      // 跳过前字收尾时的短促滑落和后一字字头。截短右窗，
      // 不把字末的气声当成新字缺少稳定音高。
      const left = Math.max(start, t - 130),
        right = Math.min(end, t + 95)
      const first = sung(v, left, t - 30, key),
        second = sung(v, t + 10, right, key)
      if (!first || !second) {
        if (
          (!first && !second) ||
          score < 0.5 ||
          off < 0.4 ||
          !v.struck(at, key, true) ||
          !v.changes?.[j]
        )
          continue
        if (!first && !obscured(v, left, t - 30, key)) continue
        if (!second && !obscured(v, t + 10, right, key)) continue
      }
      if (!v.direct && (!v.agrees(left, t - 30, key, 40) || !v.agrees(t + 10, right, key, 40)))
        continue
      note[1] = at
      notes.splice(i + 1, 0, inserted(v, at, end, key))
      break
    }
  }
}
