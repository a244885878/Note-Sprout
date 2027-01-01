import { gather } from '../evidence/blend.ts'
import { checkRecording, keys, type Frames, type Recording } from '../input.ts'
import { pitches, pitchFrame } from '../sequence/observations.ts'
import { decide } from '../transcribe.ts'

// 训练端消去了所有键共享的截距和中心化常量。这里也不使用曲目或旧谱。
export function calibratePitch(
  vocal: Frames,
  scores: Float32Array,
  weights: readonly number[],
  signal?: AbortSignal,
) {
  const w = Float32Array.from(weights)
  if (w.length !== pitches || !w.every(Number.isFinite) || scores.length % keys)
    throw new Error('逐键校准参数或帧布局不符')
  const read = pitchFrame(vocal)
  const shift = new Float32Array(keys)
  for (let at = 0; at < scores.length; at += keys) {
    const i = at / keys
    if (i % 128 === 0) signal?.throwIfAborted()
    const row = read(i)
    let before = -Infinity,
      after = -Infinity
    for (let k = 0; k < keys; k++) {
      let change = 0
      for (let j = 0; j < pitches; j++) change += row[k * pitches + j]! * w[j]!
      shift[k] = change
      const value = scores[at + k]!
      before = Math.max(before, value)
      after = Math.max(after, Math.fround(value + shift[k]!))
    }
    // 只学习同一帧内各键的相对证据。最强键相对静音的最高收益不变。
    const shared = Math.fround(before - after)
    for (let k = 0; k < keys; k++) {
      const value = Math.fround(scores[at + k]! + Math.fround(shift[k]! + shared))
      if (!Number.isFinite(value)) throw new Error('逐键校准结果超出数值范围')
      scores[at + k] = value
    }
  }
}

/** 离线实验入口。每次都从原声和分轨重新测量，在唯一一次路径搜索之前校准。 */
export function transcribeCalibrated(
  input: Recording,
  weights: readonly number[],
  signal?: AbortSignal,
) {
  const duration = checkRecording(input, signal)
  const evidence = gather(input, duration, signal)
  calibratePitch(input.vocal.frames, evidence.scores, weights, signal)
  return decide(input, evidence, duration, signal)
}
