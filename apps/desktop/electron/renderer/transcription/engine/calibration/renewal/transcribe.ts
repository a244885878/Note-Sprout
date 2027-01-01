import { checkRecording, type Recording } from '../../input.ts'
import { gather } from '../../evidence/blend.ts'
import { decide } from '../../transcribe.ts'
import { calibratePitch } from '../pitch.ts'
import type { Fourier } from './phase.ts'
import { measures, width } from './measure.ts'
import { textureWidth } from './predict.ts'

export type Model = {
  pitch: readonly number[]
  renewal: readonly number[]
  texture?: readonly number[]
}

/** 仅供离线复测。参数来自其他训练录音，声音输入中没有文件标识、片段或参照。 */
export function transcribeRenewal(
  input: Recording,
  model: Model,
  fft: Fourier,
  signal?: AbortSignal,
) {
  const { e, duration } = prepare(input, model, fft, signal)
  return decide(input, e, duration, signal)
}

export function prepare(input: Recording, model: Model, fft: Fourier, signal?: AbortSignal) {
  const duration = checkRecording(input, signal)
  const w = Float64Array.from(model.renewal)
  if (w.length !== 1 + width || !w.every(Number.isFinite)) throw new Error('重起校准参数不完整')
  const extra = model.texture === undefined ? undefined : Float64Array.from(model.texture)
  if (extra && (extra.length !== 1 + textureWidth || !extra.every(Number.isFinite)))
    throw new Error('帧内变化参数不完整')
  const e = gather(input, duration, signal)
  calibratePitch(input.vocal.frames, e.scores, model.pitch, signal)
  const read = measures(input.vocal.frames, e.proposals.length, fft, signal, !!extra)
  e.renewal = (i, edge) => {
    const row = read(i, edge)
    let value = w[0]!
    for (let j = 0; j < width; j++) value += row[j]! * w[j + 1]!
    if (extra) {
      value += extra[0]!
      for (let j = 0; j < textureWidth; j++) value += row[width + j]! * extra[j + 1]!
    }
    if (!Number.isFinite(value)) throw new Error('重起校准超出数值范围')
    return value
  }
  return { e, duration }
}
