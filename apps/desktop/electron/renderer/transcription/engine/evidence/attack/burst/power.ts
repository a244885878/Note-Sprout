import { sampleRate, tick } from '../../../input.ts'
import type { Evidence } from '../../blend.ts'
import { unit } from '../../channel.ts'
import type { Range } from './intervals.ts'

// 分轨中若只是原混音等比例衰减，不能作为独立声核放大。
// 不改原有发声收益，原本能辨出的轻唱和清唱仍可保留。
export function residual(e: Pick<Evidence, 'vocal' | 'mix'>, p: Range) {
  const first = Math.round((p.from * tick * sampleRate) / 1000)
  const last = Math.min(e.vocal.pcm.length, Math.round((p.until * tick * sampleRate) / 1000))
  let xx = 0,
    yy = 0,
    xy = 0
  for (let i = first; i < last; i++) {
    const x = e.mix.pcm[i]!,
      y = e.vocal.pcm[i]!
    xx += x * x
    yy += y * y
    xy += x * y
  }
  if (!yy || yy >= xx * 0.115) return false
  if (xy * xy > 0.82 * xx * yy) return true
  // 分离滤波可带来小于一毫秒的错位。只复核电平很低的疑似副本，
  // 不用这次局部对齐移动原声时间轴，也不影响其他候选。
  const drift = Math.round(sampleRate * 0.001)
  for (let lag = -drift; lag <= drift; lag++) {
    if (!lag) continue
    let reference = 0,
      cross = 0
    for (let i = Math.max(first, -lag); i < Math.min(last, e.mix.pcm.length - lag); i++) {
      const x = e.mix.pcm[i + lag]!
      reference += x * x
      cross += x * e.vocal.pcm[i]!
    }
    if (yy < reference * 0.115 && cross * cross > 0.82 * reference * yy) return true
  }
  return false
}

// 波形里两个相邻周期的相干功率，能量尖峰和擦音不算稳定声带振动。
export function periodicMs(pcm: Int16Array, p: Range, key: number) {
  const hz = 440 * 2 ** ((key - 69) / 12)
  const lag = Math.round(sampleRate / hz)
  // 中点左右各取一整周期，不让固定宽度的窗在高声区跨过多次
  // 周期，把两侧静音算进发声时间。每个中点只代表一毫秒。
  const width = lag
  const peaks: number[] = []
  let max = 0
  for (let time = p.from * tick - 4; time < p.until * tick + 4; time++) {
    const start = Math.round((time * sampleRate) / 1000 - (lag + width) / 2)
    if (start < 0 || start + lag + width > pcm.length) continue
    let power = 0,
      cross = 0
    for (let j = start; j < start + width; j++) {
      const x = pcm[j]!,
        y = pcm[j + lag]!
      cross += x * y
      power += x * x + y * y
    }
    const matched = 2 * cross > 0.57 * power ? cross : 0
    peaks.push(matched)
    max = Math.max(max, matched)
  }
  if (!max) return 0
  let span = 0
  for (const projected of peaks) span += unit((projected * 10) / max)
  return span
}
