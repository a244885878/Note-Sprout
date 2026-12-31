import { periodicity } from '../../../analysis/periodicity.ts'
import { unit, type Lane } from '../channel.ts'
import { lowestKey, keys, sampleRate, tick } from '../../input.ts'

const width = Math.round(sampleRate * 0.066)
const detune = 2 ** (0.38 / 12)

// 在两个已有候选的实际周期附近分别测量归一化相关。允许歌声稍微
// 偏离十二平均律，不将整段逐步扫描成另一份离散曲谱。
function periodic(pcm: Int16Array, time: number, k: number) {
  const period = sampleRate / (440 * 2 ** ((lowestKey + k - 69) / 12))
  const first = Math.floor(period / detune),
    last = Math.ceil(period * detune)
  let peak = -1
  for (let lag = first; lag <= last; lag++) {
    peak = Math.max(peak, periodicity(pcm, time - Math.round((width + lag) / 2), width, lag))
  }
  return peak
}

// 当和声与主唱同时存在，基频和复音峰可能同时偏向一个声部。
// 只仲裁同一八度以内相隔至少一个全音的两个主声候选。周期倍数
// 也可给出很强的相关，单靠它不能判定八度关系或新增发音。
export function overlap(vocal: Lane, mix: Lane, i: number) {
  const v = vocal.points[i]!,
    m = mix.points[i]!
  if (!v.best || v.singing < 0.4 || v.quiet || v.presence < 0.54 || v.confidence < 0.45) return
  const best = v.best - lowestKey
  let other = -1,
    support = 0.17
  for (let j = Math.max(0, best - 11); j <= Math.min(keys - 1, best + 11); j++) {
    if (Math.abs(j - best) < 2) continue
    const score = v.pitch[j]! + 0.22 * m.pitch[j]!
    if (v.pitch[j]! < 0.08 || score < support) continue
    other = j
    support = score
  }
  if (other < 0) return
  const time = Math.round(((i + 0.5) * tick * sampleRate) / 1000)
  const a = periodic(vocal.pcm, time, best)
  const b = periodic(vocal.pcm, time, other)
  if (b < a + 0.09 || b < 0.23) return
  const raw = periodic(mix.pcm, time, other) - periodic(mix.pcm, time, best)
  const acoustic = unit((b - 0.19) / 0.39) * unit((b - a - 0.08 + 0.22 * raw) / 0.32)
  const held = unit((support - 0.09) / 0.22)
  const strength = acoustic * held * v.presence
  if (strength > 0) return { best, other, strength }
}
