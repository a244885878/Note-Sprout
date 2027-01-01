import { impulseWeights } from '../../evidence/attack/burst/impulse.ts'
import { pitchGain, type Evidence } from '../../evidence/blend.ts'
import { keys, type Frames, type Recording } from '../../input.ts'
import { decide } from '../../transcribe.ts'
import type { Fourier } from '../renewal/phase.ts'
import { prepareTransition, type TransitionModel } from '../transition/transcribe.ts'
import { disagreements, nativeFrame, width } from './measure.ts'

export type DisagreementModel = TransitionModel & { disagreement: readonly number[] }

// 取换键测量中紧邻起点的两个窗。和当前键无关的证据也必须按同一时钟移动。
// 保留的是两路支持度之差，不让音量或候选的数量决定一处发声的总收益。
const radius = 4
function differences(e: Evidence, native: Float32Array) {
  const points = e.vocal.points
  const count = 2 * radius
  const rows = Array.from({ length: count }, () => new Float32Array(keys))
  const sum = new Float64Array(keys)
  let index = -radius
  return (i: number) => {
    while (index < i + radius) {
      const at = Math.min(points.length - 1, Math.max(0, index))
      const row = rows[(index + radius) % count]!
      for (let j = 0; j < keys; j++) sum[j] = sum[j]! - row[j]!
      nativeFrame(native, at, row)
      const original = points[at]!.pitch
      for (let j = 0; j < keys; j++) {
        row[j] = row[j]! - original[j]!
        sum[j] = sum[j]! + row[j]!
      }
      index++
    }
    return sum
  }
}

export function calibrateDisagreement(
  frames: Frames,
  e: Evidence,
  native: Float32Array,
  weights: readonly number[],
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const w = Float64Array.from(weights)
  if (w.length !== width + keys || !w.every(Number.isFinite)) throw new Error('测音分歧参数不完整')
  const read = disagreements(frames, e.vocal, native)
  const move = differences(e, native)
  const impulse = impulseWeights(e.vocal, e.mix, frames.world, signal)
  for (let i = 0; i < e.vocal.points.length; i++) {
    if (i % 128 === 0) signal?.throwIfAborted()
    const point = e.vocal.points[i]!
    const sum = move(i)
    if (point.quiet) continue
    const choice = read(i)
    if (!choice) continue
    // 前一项是所有键距共享的趋势，最后 87 项分别是各键距学到的偏差。
    // 距离从 1 开始，直接读取对应一项，等价于训练时的独热编码。
    const distance = choice.row[0]!
    let s = w[0]! + Math.log1p(distance) * w[1]! + w[width + distance]!
    for (let j = 1; j < width; j++) s += choice.row[j]! * w[j + 1]!
    if (!Number.isFinite(s)) throw new Error('测音分歧校准超出数值范围')
    const probability = Math.fround(1 / (1 + Math.exp(-s)))
    const scale = pitchGain * point.presence * impulse[i]!
    let before = -Infinity,
      after = -Infinity
    const start = i * keys
    for (let j = 0; j < keys; j++) {
      const old = e.scores[start + j]!
      const delta = Math.fround(probability * Math.fround(sum[j]! / (2 * radius)))
      const next = Math.fround(old + scale * delta)
      before = Math.max(before, old)
      after = Math.max(after, next)
      e.scores[start + j] = next
    }
    // 保留原本最强键相对休止的收益，不改变静音、候选或转接门槛。
    const shift = before - after
    for (let j = start; j < start + keys; j++) e.scores[j] = e.scores[j]! + shift
  }
}

/** 额外校准发生在唯一一次搜索前，不能读到成谱或参照。 */
export function transcribeDisagreement(
  input: Recording,
  model: DisagreementModel,
  native: Float32Array,
  fft: Fourier,
  signal?: AbortSignal,
) {
  const { e, duration } = prepareDisagreement(input, model, native, fft, signal)
  return decide(input, e, duration, signal)
}

export function prepareDisagreement(
  input: Recording,
  model: DisagreementModel,
  native: Float32Array,
  fft: Fourier,
  signal?: AbortSignal,
) {
  const { e, duration } = prepareTransition(input, model, native, fft, signal)
  calibrateDisagreement(input.vocal.frames, e, native, model.disagreement, signal)
  return { e, duration }
}
