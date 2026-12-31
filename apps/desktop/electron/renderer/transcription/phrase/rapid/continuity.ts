import type { Phrasing } from '../../../../../src/library/score/phrasing'
import { heldVowel, newSyllable } from '../articulation.ts'
import { keyLevels, pitchFrame as tick, type Voice } from '../../analysis/frames.ts'
import { position } from '../../analysis/focus.ts'

type Note = Phrasing[number]

// 单独的逐键弱峰可能只是持续元音的泛音。若字头、音素或同键的
// 持续强度也重新起过，就和强峰一样保护。前后两轮合音共用这一判断。
export function renewed(v: Voice, at: number, key: number) {
  if (v.struck(at, key, true)) return true
  if (!v.polyphony || !v.struck(at, key)) return false
  const i = Math.round(at / 20)
  if (v.changes?.[i] || v.articulation?.[i] === newSyllable) return true
  const index = tick(at)
  // 两种微弱峰必须彼此靠近，不能用两个相邻字的证据拼一次起音。
  for (let j = index - 3; j <= index + 4; j++) {
    if ((v.polyphony[v.polyphony.length / 2 + j * 88 + key - 21] ?? 0) < 0.46 * 255) continue
    const time = (j * 256) / 22.05
    if (v.peak(Math.max(at - 30, time - 30), Math.min(at + 35, time + 30)) >= 0.16) return true
  }
  const strength = (j: number) => (v.polyphony![(index + j) * 88 + key - 21] ?? 0) / 255
  const weaker = Math.min(strength(-4), strength(2))
  return weaker >= 0.45 && Math.min(strength(-2), strength(-1)) < weaker - 0.24
}

// 元音末端滑过另一个音高，后面只剩无声辅音。只在前一字
// 已唱稳、此处没有新起声且各路都没有稳定目标时，撤销多余落键。
// 保留原来的收尾，不能让前一键一直响到下一字。
export function fadingTail(v: Voice, prev: Note, note: Note) {
  const [a, b, key] = note
  if (
    !v.polyphony ||
    !v.direct ||
    a - prev[1] > 20 ||
    b - a < 130 ||
    b - a > 360 ||
    Math.abs(key - prev[2]) > 7 ||
    v.struck(a, key) ||
    v.interrupted(prev[1], a)
  )
    return false
  if (
    v.peak(a - 50, b - 60) > 0.18 ||
    v.peak(a - 30, a + 125, 1) < 0.48 ||
    v.peak(a - 95, a - 20, 2) < 0.78 ||
    v.peak(b - 75, b - 20, 2) > 0.4
  )
    return false
  const s = v.center(a, b, key)
  if (
    s.clear >= 65 ||
    s.stable >= 35 ||
    s.near + s.weak >= 40 ||
    position(v.direct, a, b, key, 0.5).fit >= 40
  )
    return false
  if (v.center(Math.max(prev[0], a - 200), prev[1], prev[2]).near < 75) return false
  for (let i = tick(a); i < tick(b); i++)
    if (v.polyphony[i * 88 + key - 21]! >= 0.3 * 255) return false
  return true
}

// 基频有时在持续音的中部短暂失去置信度。只在两端各有一致的
// 音高、中央声部和逐键持续全程稳定时跨过空白，不能跨过另一键。
function steadyVowel(v: Voice, left: Note, right: Note) {
  const [a, b, hint] = right
  const key = left[2]
  if (!v.direct || !v.polyphony || a !== left[1]) return false
  const i = Math.round(a / 20)
  let held = 0
  for (let j = i - 2; j <= i + 2; j++) {
    if (v.articulation?.[j] === heldVowel) held++
    if (v.syllables[j * 3 + 2]! < 0.92 || v.articulation?.[j] === newSyllable || v.changes?.[j])
      return false
  }
  if (held < 2) return false
  for (let j = tick(a - 50); j <= tick(a + 50); j++)
    if ((v.polyphony[j * 88 + key - 21] ?? 0) < 0.65 * 255) return false
  const main = position(v.direct, a - 55, a + 55, key, 0.5)
  if (main.fit < 96 || main.fit !== main.voiced || main.loss > 8) return false
  const start = Math.max(left[0], a - 160),
    end = Math.min(b, a + 160)
  if (!v.agrees(start, a, key, 40) || !v.agrees(a, end, key, 40)) return false
  const span = v.center(start, end, key)
  if (span.near !== span.clear) return false
  // 初稿另写了一键时还要核对整颗音。后半段真正唱到另一键、
  // 伴唱同时存在或有独立起声，均不能合掉。
  if (hint === key) return true
  if (b - a > 240 || Math.abs(hint - key) > 7 || v.struck(a, hint)) return false
  // 后一个字可能偏晚。末尾的几帧可能被整段均值淹没，
  // 即使基频恰好缺失，也保留独立的逐键起声或连续激活。
  let heldFrames = 0
  for (let j = tick(a); j < tick(b); j++) {
    heldFrames = (v.polyphony[j * 88 + hint - 21] ?? 0) >= 0.36 * 255 ? heldFrames + 1 : 0
    if (heldFrames >= 3) return false
  }
  const lead = position(v.direct, a, b, key, 0.5)
  const { own, extra } = keyLevels(v.polyphony, a, b, key, hint)
  const rightSide = v.center(a, b, key)
  return (
    lead.fit >= 0.85 * (b - a) &&
    lead.loss <= 8 &&
    own >= 0.65 &&
    extra < 0.2 &&
    rightSide.near === rightSide.clear &&
    rightSide.near >= 0.45 * (b - a)
  )
}

// 有些收声峰落在一个持续元音内部，初稿把同一个字拆成两键。
// 用中央声部、逐键持续和波形周期共同核对，不能只看音高和音量。
export function oneTone(v: Voice, left: Note, right: Note) {
  const [a, b, hint] = right
  const key = left[2]
  if (
    !v.direct ||
    !v.polyphony ||
    a - left[1] > 15 ||
    a - left[0] > 440 ||
    Math.min(left[1] - left[0], b - a) < 95
  )
    return false
  const i = Math.round(a / 20)
  const { on, off, dip } = v.attack(a)
  if (
    on >= 0.16 ||
    dip >= 4 ||
    v.attack(left[0]).on < 0.4 ||
    v.articulation?.[i] === newSyllable ||
    v.changes?.[i] ||
    renewed(v, a, key)
  )
    return false
  if (v.interrupted(left[1] - 8, a + 8) || v.peak(a - 65, a - 20, 2) < 0.78) return false
  // 初稿边界不一定正好落在第二个字头。先排除首键和下一组
  // 已有的起声，再检查交界两侧有无独立的第二击。
  const from = Math.max(a - 180, left[0] + 60),
    to = Math.min(a + 185, b - 50)
  for (let j = Math.ceil(from / 20); j <= Math.floor(to / 20); j++) {
    if (v.syllables[j * 3]! < 0.4) continue
    const time = j * 20
    if (v.struck(time, key, true) || (hint !== key && v.struck(time, hint, true))) return false
  }
  if (on < 0.05 && off < 0.08 && dip < 1.5 && steadyVowel(v, left, right))
    return v.continuousTone(a, key)
  if (hint !== key || v.struck(a, key)) return false
  // 平稳发声也可能在同一个音高上换字。没有元音延续标记时，
  // 还要能把初稿的第二击解释为一次收声。
  if (v.articulation?.[i] !== heldVowel && v.peak(a - 40, a + 45, 1) < 0.22) return false
  if (v.peak(a + 5, a + 45, 2) < 0.65 && (on >= 0.07 || off < 0.4)) return false
  const before = v.center(a - 85, a, key),
    after = v.center(a, a + 85, key)
  if (Math.min(before.near, after.near) < 60 || Math.abs(before.median - after.median) > 0.48)
    return false
  const mic = position(v.direct, a - 55, a + 55, key, 0.5)
  if (mic.fit < 80 || mic.fit < mic.voiced * 0.85) return false
  for (let j = tick(a - 40); j <= tick(a + 40); j++) {
    if ((v.polyphony[j * 88 + key - 21] ?? 0) < 0.42 * 255) return false
  }
  return v.continuousTone(a, key)
}
