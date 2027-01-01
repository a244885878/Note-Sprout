import { impulseWeights } from './attack/burst/impulse.ts'
import { bursts, type Burst } from './attack/burst/detect.ts'
import { continuity } from './pitch/continuity.ts'
import { vibrato } from './pitch/vibrato.ts'
import { glides } from '../phrase/motion.ts'
import { keys, lowestKey, tick, type Recording } from '../input.ts'
import { observe, type Lane } from './channel.ts'
import { similarity, type Matches } from '../phrase/similarity.ts'
import { vowelChanges } from './attack/vowel/change.ts'
import { openings } from './attack/closure.ts'
import { pitchPreference, preference } from './pitch/chroma.ts'
import { overlap } from './pitch/overlap.ts'
import type { Boundary } from './boundary.ts'

export type Evidence = {
  /** 可选的同键重新发声对数优势。逐帧读取，不能依据已选音符修改。 */
  renewal?: (frame: number, edge: Boundary) => number
  /** 同时有保持和换键两种选择时，额外基频测量给换键带来的对数优势。 */
  transition?: (frame: number, from: number, to: number, edge: Boundary) => number
  vocal: Lane
  bursts: (Burst | undefined)[]
  mix: Lane
  matches: Matches
  vowels: ReturnType<typeof vowelChanges>
  openings: ReturnType<typeof openings>
  /** 每 10 ms 每个键相对于休止的发声收益。 */
  scores: Float32Array
  /** 发生周期复核且支持另一候选的键，仅用于追溯。 */
  supported: Uint8Array
  /** 遮挡前后在两路保持相位的声部。 */
  sustained: Uint8Array
  /** 两个以上连续摆动周期指向的中心键。 */
  centers: Uint8Array
  /** 可作为一个发音开头的键。发声前的辅音允许先于稳定音高出现。 */
  proposals: number[][]
}

// 同一份音高支持在主评分与离线校准中使用同一量纲。
export const pitchGain = 1.47

function emissions(
  vocal: Lane,
  mix: Lane,
  matches: Matches,
  world: Int32Array,
  signal?: AbortSignal,
) {
  const sustained = continuity(vocal, mix, signal)
  const curves = vibrato(vocal, signal)
  const weights = impulseWeights(vocal, mix, world, signal)
  const arcs = glides(vocal.points)
  const profile = pitchPreference(vocal.points)
  const scores = new Float32Array(vocal.points.length * keys)
  const centers = new Uint8Array(vocal.points.length)
  const supported = new Uint8Array(vocal.points.length)
  const proposed: number[][] = Array.from({ length: vocal.points.length }, () => [])
  // 同一键连续得到支持时，起点只枚举一次。这里没有按音符切分。
  const last = new Int32Array(keys).fill(-1)
  for (let i = 0; i < vocal.points.length; i++) {
    if (i % 512 === 0) signal?.throwIfAborted()
    const v = vocal.points[i]!,
      m = mix.points[i]!
    const partner = vocal.points[matches.target[i]!]
    const curve = curves[i]
    if (curve) centers[i] = Math.round(curve.center)
    const arc = arcs[i]
    const second = arc ? undefined : overlap(vocal, mix, i)
    if (second) supported[i] = second.other + lowestKey
    const level = v.presence * weights[i]!
    const heard = level * (v.confidence * 0.47 + v.support * 0.24 + v.singing * 0.29)
    const direct = m.loud * (0.28 + 0.72 * m.confidence)
    const uncertain = (1 - v.confidence) * v.singing
    const silence = -1.35 + heard * 1.02
    for (let k = 0; k < keys; k++) {
      const stem = v.pitch[k]!
      const original = m.pitch[k]! * direct
      // 主声已很清楚时，混音不能凭音量覆盖它。主声受损时，保留被分离
      // 削弱的字头，但仍要求人声本身有发音证据。两路不重复加票。
      let pitch = Math.max(
        0.9 * stem + 0.1 * original,
        Math.min(1, 0.52 * stem + (0.21 + 0.61 * uncertain) * original),
      )
      // 有歧义时改变已有音高证据的权重。滑音仍由连续曲线处理。
      if (second) {
        if (k === second.other) pitch += second.strength * (1 - pitch)
        if (k === second.best) pitch *= 1 - 0.65 * second.strength
      }
      // 保留短时变强的竞争者，不允许它凭响度直接取代持续主声。
      if (sustained[i]) {
        if (k + lowestKey === sustained[i]) pitch = Math.max(pitch, 0.78)
        else pitch *= 0.45
      }
      let strength = v.quiet ? -3.5 : silence + level * pitchGain * pitch
      // 连续颤音依据同一中心比较附近几个已有的键。保留原来的
      // 发声强度和起止证据，不能凭拟合结果越过停唱。
      if (curve && !v.quiet) {
        const d = Math.abs(curve.center - k - lowestKey)
        if (d <= 2.4) {
          const support = Math.max(v.support, 0.38 * level + 0.35 * v.confidence + 0.27 * v.singing)
          const steady = silence + 1.425 * level * support * Math.exp(-0.92 * d * d)
          strength += 0.88 * (steady - strength)
        }
      }
      // 连续滑音以两端的音高解释中间经过的频率。仍在同一条路径上
      // 比较休止、换键和保持，音高曲线原样留给演奏层。
      if (arc) {
        const key = k + lowestKey
        if (key === arc.from || key === arc.to) {
          const toward = key === arc.from ? 1 - arc.progress : arc.progress
          strength = Math.max(strength, silence + 1.25 * level * toward)
        } else strength = Math.min(strength, 0)
      }
      // 相似乐句只影响局部已经存在的候选。支持度不足时另一遍再清楚也不补音。
      const hint =
        partner && pitch > 0.22 ? 0.18 * matches.weight[i]! * partner.pitch[k]! * v.loud : 0
      const adjacent = stem > 0.13 && !arc ? preference(profile, v, k + lowestKey) : 0
      scores[i * keys + k] = strength + hint + adjacent
      if (strength > 0.03) {
        for (let t = Math.max(0, i - 6, last[k]! + 1); t <= i; t++) proposed[t]!.push(k + lowestKey)
        last[k] = i
      }
    }
  }
  return { sustained, scores, supported, centers, proposals: proposed }
}

export function gather(input: Recording, duration: number, signal?: AbortSignal): Evidence {
  const steps = Math.ceil(duration / tick)
  const vocal = observe(input.vocal, steps, signal)
  const mix = observe(input.mix, steps, signal)
  const matches = similarity({ vocal }, signal)
  const measured = {
    vocal,
    mix,
    ...emissions(vocal, mix, matches, input.vocal.frames.world, signal),
  }
  return {
    ...measured,
    matches,
    vowels: vowelChanges(vocal, mix, signal),
    openings: openings(vocal, signal),
    bursts: bursts(measured, signal),
  }
}
