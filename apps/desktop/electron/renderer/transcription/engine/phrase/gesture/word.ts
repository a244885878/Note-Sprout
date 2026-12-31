import { sampleRate, tick } from '../../input.ts'
import type { Evidence } from '../../evidence/blend.ts'

// 分轨可能削弱换字的声压和起声峰。两路的音素时钟都是 20 ms，
// 允许相邻一格的错位。混音起声必须在主唱侧也有起收或换字标记，
// 单独的伴奏峰不能阻断滑音。
export function otherWord(e: Evidence, i: number) {
  const q = e.vocal.points[i]!
  if (!(q.change && q.phone === 2)) {
    if (q.onset < 0.22) return false
    let release = 0
    for (let j = i - 3; j < i; j++) release = Math.max(release, e.vocal.points[j]?.release ?? 0)
    if (release < 0.3) return false
  }
  for (let j = i - 2; j <= i + 2; j++) {
    const m = e.mix.points[j]
    if (!m || m.onset < 0.6 || (!m.change && m.phone !== 2)) continue
    for (let k = j - 4; k < j; k++) {
      if ((e.mix.points[k]?.release ?? 0) > 0.45) return true
    }
  }
  return false
}

// 20 ms 的音节测量被两个相邻的 10 ms 帧共用。前半格可能仍在
// 前一字的低谷里，确认独立起字时只从测量中心开始累计平台。
function startsWord(e: Evidence, i: number) {
  const p = e.vocal.points
  const q = p[i]!
  if (q.onset > 0.6 && q.onset - (p[i - 1]?.onset ?? 0) > 0.28 && (q.change || q.phone === 2))
    return true
  return otherWord(e, i)
}

// 独立字头可能落在音素中心后半帧。20 ms 的平滑窗会提前看到
// 下一字的能量。只在已有闭合证据时，比较帧中点之前的半帧和
// 随后一整帧。若前半仍在低谷，不让这一格参与平台计时。
export function wordStart(e: Evidence, i: number) {
  const at = i + (i % 2)
  if (!at || !startsWord(e, at - 1)) return
  if ((e.openings[at]?.depth ?? 0) < 6) return at
  const pcm = e.vocal.pcm
  const start = Math.round((at * tick * sampleRate) / 1000)
  const size = Math.round((tick * sampleRate) / 2000)
  if (start + 3 * size > pcm.length) return at
  let early = 0,
    late = 0
  for (let j = 0; j < size; j++) {
    early += pcm[start + j]! ** 2
    late += pcm[start + size + j]! ** 2 + pcm[start + 2 * size + j]! ** 2
  }
  return late > 12 * early ? at + 1 : at
}
