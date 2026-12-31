import { periodicity } from '../../../analysis/periodicity.ts'
import { sampleRate, tick } from '../../input.ts'

// 只检验模型已经提出的音高。比较几段整周期，再在相关峰的
// 两个邻点间插值，避免高音区取整一个采样就跨过半音判据。
export function localPitch(pcm: Int16Array, index: number, key: number, single = false) {
  const hz = 440 * 2 ** ((key - 69) / 12)
  // 快句的边界可能只剩一整周期。此时专门比较相邻的两个周期。
  const cycles = single ? 1 : Math.min(4, Math.max(1, Math.round(0.009 * hz)))
  const period = sampleRate / hz
  const hop = cycles * period
  const span = Math.round(Math.max(0.012 * sampleRate, 1.7 * period))
  const center = Math.round(((index + 0.5) * tick * sampleRate) / 1000)
  const tolerance = 2 ** (1.35 / 12)
  const first = Math.floor(hop / tolerance),
    last = Math.ceil(hop * tolerance)
  const score = (lag: number) => periodicity(pcm, center - Math.round((span + lag) / 2), span, lag)
  let lag = 0,
    best = single ? 0.68 : 0.72
  for (let i = first; i <= last; i++) {
    const r = score(i)
    if (r > best) {
      best = r
      lag = i
    }
  }
  if (!lag || lag === first || lag === last) return 0
  const left = score(lag - 1),
    right = score(lag + 1)
  const d = 2 * best - left - right
  const fraction = d > 1e-7 ? (0.5 * (right - left)) / d : 0
  return key + 12 * Math.log2(hop / (lag + fraction))
}
