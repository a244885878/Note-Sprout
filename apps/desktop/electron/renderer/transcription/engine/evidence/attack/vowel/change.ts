import { lowestKey } from '../../../input.ts'
import { unit, type Lane } from '../../channel.ts'
import { harmonics, contrast } from './spectrum.ts'

type Change = { key: number; strength: number }

function evidence(v: Lane, i: number, key: number) {
  const k = key - lowestKey
  let left = 0,
    right = 0,
    l = -100,
    r = -100,
    low = 0,
    stop = 0,
    start = 0,
    trigger = 0,
    word = 0
  for (let j = i - 8; j < i + 8; j++) {
    const p = v.points[j]!,
      d = j - i
    if (d < -1) {
      left += p.pitch[k]! * p.presence
      l = Math.max(l, p.level)
    }
    if (d >= 1) {
      right += p.pitch[k]! * p.presence
      r = Math.max(r, p.level)
    }
    if (d >= -5 && d <= 1) stop = Math.max(stop, p.release)
    if (d >= -2 && d <= 3) {
      start = Math.max(start, p.onset)
      trigger = Math.max(trigger, p.attack[k]! / 255)
      word = Math.max(word, p.phone === 2 ? 1 : Number(p.change) * 0.65)
    }
    if (d >= -4 && d <= 2) low = Math.min(low, p.level)
  }
  return {
    held: Math.min(left, right) / 7,
    depth: Math.min(l, r) - low,
    stop,
    start,
    trigger,
    word,
  }
}

// 内外两对观测检查频谱变化是否集中在字界。分别比较 10、30 和
// 50 ms 的差异，排除长元音上逐渐改变的口型及音量起伏。
function strength(v: Lane, tone: ReturnType<typeof harmonics>, i: number, key: number) {
  const { held, depth, stop, start, trigger, word } = evidence(v, i, key)
  if (held <= 0.54) return 0
  const a = tone(i - 7),
    b = tone(i - 4),
    c = tone(i + 3),
    d = tone(i + 6)
  if (!a || !b || !c || !d) return 0
  const immediate = contrast(tone(i - 2), tone(i + 1))
  const near = contrast(tone(i - 3), tone(i + 2))
  const short = contrast(tone(i - 1), tone(i))

  // 两侧都有收声和起声时，结合发音标记与同键起音。
  // 深闭口的时刻交给采样级闭口检测，不在两侧另设切点。
  const paired = unit((Math.sqrt(start * stop) - 0.29) / 0.23)
  const sharp =
    unit((immediate - 0.18) / 0.33) * unit((near - 0.18) / 0.28) * unit((short - 0.04) / 0.12)
  const wordEdge =
    0.7 *
    sharp *
    unit((held - 0.54) / 0.2) *
    paired *
    unit((trigger - 0.38) / 0.23) *
    unit(word / 0.65) *
    unit((11 - depth) / 4)

  // 没有停顿时需要两个稳定的、不同的元音。跨界距离须显著
  // 大于两侧内部的自然波动，且大部分变化在中心短窗内完成。
  const change = 0.25 * (contrast(a, c) + contrast(b, c) + contrast(a, d) + contrast(b, d))
  const noise = Math.sqrt((contrast(a, b) ** 2 + contrast(c, d) ** 2) * 0.5)
  const stable = unit((0.11 - noise) / 0.06) * unit((held - 0.62) / 0.26)
  const motion = unit((change - 2 * noise - 0.12) / 0.18) * unit((short - 0.035) / 0.09)
  const sudden = unit((immediate - change * 0.4 - 0.02) / 0.13)
  const vowel = 0.84 * motion * sudden * unit((near - 0.15) / 0.2) * stable
  return Math.max(wordEdge, vowel)
}

export function vowelChanges(vocal: Lane, mix: Lane, signal?: AbortSignal) {
  const tone = harmonics(vocal),
    original = harmonics(mix)
  const p = vocal.points
  const raw = new Float64Array(p.length)
  const out = Array<Change | undefined>(p.length)
  for (let i = 8; i < p.length - 8; i++) {
    if (i % 128 === 0) signal?.throwIfAborted()
    const k = p[i - 4]!.best
    if (k && k === p[i + 3]!.best) raw[i] = strength(vocal, tone, i, k)
  }
  for (let i = 8; i < p.length - 8; i++) {
    const peak = raw[i]!
    if (peak < 0.48) continue
    // 同一处换字只给一个切点。如果前后已有另一个独立起收，不
    // 借用相邻音节的谐波证据。
    let highest = true
    for (let d = 1; d <= 7; d++) if (raw[i - d]! >= peak || raw[i + d]! > peak) highest = false
    const left = p[i - 4]!,
      right = p[i + 3]!
    if (
      !highest ||
      Math.min(left.singing, right.singing) < 0.4 ||
      Math.max(left.onset, right.release) > 0.86
    )
      continue
    const key = left.best,
      k = key - lowestKey
    const a = mix.points[i - 4]!,
      b = mix.points[i + 3]!
    // 混音也能清楚地听见这个键时，用它排除分轨产生的突变。
    if (a.best === key && b.best === key && Math.min(a.pitch[k]!, b.pitch[k]!) > 0.62) {
      const before = original(i - 4),
        after = original(i + 3)
      if (before && after && contrast(before, after) < 0.21) continue
    }
    out[i] = { key, strength: peak }
  }
  return out
}
