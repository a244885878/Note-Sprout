import type { Phrasing } from '../../../../src/library/score/phrasing'
import { position } from '../analysis/focus.ts'
import type { Voice } from '../analysis/frames.ts'

// 只处理有清晰中央主唱参照的混音。原谱突跳到双声道边缘，
// 而相邻主唱仍在同一音区时，不把边缘的帮唱、混响当作独立按键。
export function leadNotes(v: Voice, source: Phrasing) {
  const direct = v.direct
  if (!direct) return source
  const spatial = source.map(([a, b, k]) => position(direct, a, b, k))
  const anchor = spatial.map((p) => p.loss < 5 && p.width < -9 && p.fit >= 64)
  if (anchor.filter(Boolean).length < Math.max(2, source.length * 0.18)) return source
  const side = spatial.map((p, i) => {
    const [start, end, key] = source[i]!
    const { on, dip } = v.attack(start)
    // 主唱可能在一句之中移向一边。原声里的两个基频测量一致，且
    // 仍接在同一条旋律线上时，不能仅凭中央声像变弱删掉这个字。
    if (p.loss > 9) {
      const left = source[i - 1]
      const right = source[i + 1]
      const linked =
        (left && start - left[1] <= 90 && Math.abs(left[2] - key) <= 4) ||
        (right && right[0] - end <= 90 && Math.abs(right[2] - key) <= 4)
      if (linked) {
        const raw = v.center(start, end, key)
        if (raw.near >= Math.max(55, (end - start) * 0.42) && raw.stable >= 55) return false
      }
    }
    return (
      (p.width > -6 &&
        p.loss > 9 &&
        p.fit < Math.min(64, (end - start) * 0.42) &&
        on < 0.32 &&
        (dip < 5 || p.loss > 12)) ||
      (p.loss > 12 && p.level < v.typical - 12 && p.fit < 48 && on < 0.4)
    )
  })
  for (let i = 1; i < source.length - 1; i++) {
    const [from, , key] = source[i]!
    const left = source[i - 1]!
    if (!anchor[i - 1] && spatial[i - 1]!.loss > 5) continue
    if (from - left[1] > 90 || Math.abs(left[2] - key) < 8) continue
    let end = i
    while (
      end < source.length &&
      source[end]![1] - from <= 1100 &&
      Math.abs(source[end]![2] - left[2]) >= 7 &&
      spatial[end]!.loss > 8 &&
      spatial[end]!.level < v.typical - 7 &&
      v.attack(source[end]![0]).on < 0.48
    )
      end++
    if (end === i || end >= source.length) continue
    const next = source[end]!
    if (
      Math.abs(next[2] - left[2]) > 6 ||
      next[0] - source[end - 1]![1] > 130 ||
      spatial[end]!.loss > 7
    )
      continue
    // 强主唱前后短暂只剩远处的高声部。其间留白，不能平移八度凭空补音。
    if (spatial.slice(i, end).some((p) => p.loss > 12 && p.voiced < 48)) side.fill(true, i, end)
  }
  return source.filter((_, i) => !side[i])
}

// 只根据当前片段的稳定基频和主唱声像纠音。静音两侧按各自实际时长计算。
export function verifiedKey(v: Voice, start: number, end: number, key: number) {
  const s = v.center(start, end, key)
  const target = Math.round(s.median)
  if (
    target === key ||
    s.stable < Math.min(80, (end - start) * 0.5) ||
    s.stable < 45 ||
    s.share < 0.51 ||
    Math.abs(s.median - key) < 0.73
  )
    return key
  const leap = Math.abs(target - key) > 2
  if (
    leap &&
    (s.near + s.weak >= 40 ||
      s.share < 0.74 ||
      s.clear < 95 ||
      (s.clear < 0.75 * (end - start) && Math.abs(target - key) !== 12))
  )
    return key
  if (s.near + s.weak > s.stable * 0.67 && (s.share < 0.72 || Math.abs(s.median - key) < 0.68))
    return key
  if (v.direct) {
    const focus = position(v.direct, start, end, target)
    if (focus.fit < Math.min(120, (end - start) * 0.5) || focus.loss > 8) return key
  }
  return target
}
