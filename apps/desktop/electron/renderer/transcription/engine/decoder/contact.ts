import { periodicity } from '../../analysis/periodicity.ts'
import type { Lane } from '../evidence/channel.ts'
import { sampleRate, tick } from '../input.ts'

// 只在疑似停唱的低谷里复核周期。两个基频模型都可能在很弱的字尾失锁。
// 同一帧会被相邻的转接候选反复考察，结果仅在本次解码中共享。
function cycles(pcm: Int16Array, original: Int16Array, i: number) {
  const mid = Math.round(((i + 0.5) * tick * sampleRate) / 1000)
  const width = Math.round(sampleRate * 0.016)
  for (let lag = 24; lag <= 286; lag += 2) {
    const from = mid - Math.round((width + lag) / 2)
    const voice = periodicity(pcm, from, width, lag)
    if (voice < 0.65 && (voice <= 0.25 || periodicity(original, from, width, lag) < 0.72)) continue
    // 确认有完整的往返。只有缓慢变化或直流偏置时，较短延迟同样相似。
    const half = lag / 2
    if (voice - periodicity(pcm, mid - Math.round((width + half) / 2), width, half) > 0.17)
      return true
  }
  return false
}

// 更长的周期可能是低音延续，也可能是交流声。只按低谷之前
// 实际测到的基频复核，要求两个声源在该周期上同时高度相似。
function lowVoice(vocal: Lane, original: Lane, i: number) {
  for (let t = i - 1; t >= Math.max(0, i - 16); t--) {
    const q = vocal.points[t]!
    if (q.quiet) return false
    if (q.singing < 0.35 || q.confidence < 0.5 || !q.fundamental) continue
    const period = sampleRate / (440 * 2 ** ((q.fundamental - 69) / 12))
    if (period <= 286 || period > sampleRate * 0.025) return false
    const lag = Math.round(period)
    const mid = Math.round(((i + 0.5) * tick * sampleRate) / 1000)
    const at = mid - lag
    return (
      periodicity(vocal.pcm, at, lag, lag) > 0.92 &&
      periodicity(original.pcm, at, lag, lag) > 0.92 &&
      periodicity(vocal.pcm, mid - Math.round(0.75 * lag), lag, Math.round(lag / 2)) < 0.6
    )
  }
  return false
}

// 转接的左音可以保持到右字，也可能在换气前已结束。先有明确收声、
// 后有明确起声，中间至少连续 40 ms 低于两侧且无可测周期，才选择留空。
// 截止点只限制转接那段不确定的延长，不能回退到已唱稳的音符内部。
export function contactLimit(vocal: Lane, original: Lane) {
  const { points, pcm } = vocal
  const cache = new Int8Array(points.length)
  function pitched(i: number) {
    if (!cache[i]) cache[i] = cycles(pcm, original.pcm, i) || lowVoice(vocal, original, i) ? 1 : -1
    return cache[i] === 1
  }
  return (i: number) => {
    if (i < 5) return i
    let after = -100,
      attack = 0
    for (let j = i - 2; j < Math.min(i + 7, points.length); j++) {
      const q = points[j]!
      if (j >= i && q.singing > 0.35) after = Math.max(after, q.level)
      attack = Math.max(attack, q.onset)
    }
    if (attack < 0.4 || after <= -58) return i
    let until = i
    for (let j = i - 1; j >= Math.max(0, i - 15); j--) {
      const q = points[j]!
      if (q.quiet || (q.singing > 0.48 && i - j > 2)) break
      if (q.singing > 0.25 || q.level > after - 10) {
        until = j
        continue
      }
      if (until - j < 4) continue
      let before = -100,
        release = 0
      for (let k = Math.max(0, j - 10); k <= j; k++) {
        const p = points[k]!
        if (p.singing > 0.35) before = Math.max(before, p.level)
        release = Math.max(release, p.release)
      }
      if (release < 0.45) continue
      const low = Math.min(before, after) - 10
      let pause = true
      for (let t = j; t < j + 4; t++) {
        if (points[t]!.level > low || pitched(t)) {
          pause = false
          break
        }
      }
      if (!pause) continue
      let at = j
      while (at > Math.max(0, i - 16)) {
        const p = points[at - 1]!
        if (p.singing > 0.25 || p.level > low || pitched(at - 1)) break
        at--
      }
      // 留出两帧收尾，以免把一个渐弱的辅音截在谷底之前。
      return at + 2
    }
    return i
  }
}
