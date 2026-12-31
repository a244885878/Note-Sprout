import type { Phrasing } from '../../../../../src/library/score/phrasing'
import { frame, pitchFrame, type Voice } from '../../analysis/frames.ts'
import { position } from '../../analysis/focus.ts'
import { inserted } from '../connections.ts'
import { heldVowel } from '../articulation.ts'

// 两侧先分别确认是同一个键。换键的滑音、尾声的混响或边缘
// 声部突然变响时，不能把中间的一次低谷解释成同键连唱。
function sung(v: Voice, a: number, b: number, key: number) {
  const note = v.center(a, b, key)
  if (note.near < Math.max(50, (b - a) * 0.55) || Math.abs(note.median - key) > 0.53) return false
  const main = v.direct && position(v.direct, a, b, key, 0.5)
  if (main && (main.fit < Math.max(48, (b - a) * 0.48) || main.loss > 8)) return false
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
    for (let j = frame(a + 75); j <= frame(b - 80); ++j) {
      const t = j * 5,
        level = v.level[j]!
      if (level > v.level[j - 1]! || level >= v.level[j + 1]!) continue
      const left = Math.max(a, t - 120),
        right = Math.min(b, t + 130)
      const before = v.range(left, t - 20).high,
        after = v.range(t + 20, right).high
      const dip = Math.min(before, after) - level
      if (dip < 5.5 || Math.min(before, after) < v.floor + 8 || after < before - 10) continue
      let at = t
      while (at < t + 70 && v.level[frame(at)]! < after - 4) at += 5
      if (at - t >= 70 || at - a < 95 || b - at < 75 || !v.struck(at, key)) continue
      const closed = level < v.floor && dip > 20 && v.struck(at, key, true)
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
      if (!sung(v, left, t - 10, key) || !sung(v, at, right, key)) continue
      let end = at
      if (closed) {
        end = t
        while (end > t - 75 && v.level[frame(end)]! < before - 5) end -= 5
        if (end - a < 80 || at - end > 65) continue
      }
      note[1] = end
      notes.splice(i + 1, 0, inserted(v, at, b, key))
      break
    }
  }
}
