import { continues } from './sustain.ts'
import { sampleRate, tick } from '../../../input.ts'
import { unit, type Lane } from '../../channel.ts'

// 分析窗会把一个短冲击涂到相邻几帧上。以实际样本复核，
// 每毫秒的中点取 4 ms 功率，数出高于这次峰值 2% 的时长。
// 首尾不足一帧时只计算录音内的时刻。
function audibleMs(pcm: Int16Array, from: number, until: number) {
  const scale = sampleRate / 1000
  const stop = Math.min(until * tick, pcm.length / scale)
  let left = Math.round(Math.max(from * tick - 2, 0) * scale),
    right = left,
    power = 0,
    peak = 0
  const levels: number[] = []
  for (let ms = from * tick + 0.5; ms < stop; ms++) {
    const end = Math.min(pcm.length, Math.round((ms + 2) * scale))
    while (right < end) power += pcm[right++]! ** 2
    const begin = Math.round((ms - 2) * scale)
    while (left < begin) power -= pcm[left++]! ** 2
    peak = Math.max(peak, power)
    levels.push(power)
  }
  let duration = 0
  for (const level of levels) if (level > peak * 0.02) duration++
  return duration
}

// 两侧都退下 18 dB 的孤立峰才需要复核。超过 80 ms 的连续区间沿用原证据。
// 只降低发声收益。两路都缺少可持续的周期时也保留候选竞争。
export function impulseWeights(vocal: Lane, mix: Lane, world: Int32Array, signal?: AbortSignal) {
  const { points, pcm } = vocal
  const weight = new Float32Array(points.length).fill(1)
  for (let j = 0; j < points.length; j++) {
    if (j % 512 === 0) signal?.throwIfAborted()
    const point = points[j]!
    if (
      point.quiet ||
      point.confidence < 0.4 ||
      (points[j - 1]?.level ?? -100) >= point.level ||
      (points[j + 1]?.level ?? -100) > point.level
    )
      continue
    const low = point.level - 18
    let from = j,
      until = j + 1
    while (from > 0 && j - from < 8 && points[from - 1]!.level > low) from--
    while (until < points.length && until - j <= 8 && points[until]!.level > low) until++
    if (until - from > 8) continue
    const ms = audibleMs(pcm, from, until)
    const key = Math.abs(point.fundamental - point.best) < 0.6 ? point.fundamental : point.best
    if (ms >= 40 || continues(pcm, j, key, world) || continues(mix.pcm, j, key, world)) continue
    const factor = 1 - 0.5 * unit((40 - ms) / 6)
    for (let i = from; i < until; i++) weight[i] = Math.min(weight[i]!, factor)
    j = until - 1
  }
  return weight
}
