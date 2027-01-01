import type { Recording } from '../../input.ts'
import type { Fourier } from '../renewal/phase.ts'
import { prepare, type Model } from '../renewal/transcribe.ts'
import { decide } from '../../transcribe.ts'
import { context, timingWidth, width } from './context.ts'

export type TransitionModel = Model & { transition: readonly number[]; timing?: boolean }

/** 只校准相接两音间的换键选择，不增删候选，也不改变每帧各键的发声分。 */
export function prepareTransition(
  input: Recording,
  model: TransitionModel,
  native: Float32Array,
  fft: Fourier,
  signal?: AbortSignal,
) {
  signal?.throwIfAborted()
  const w = Float64Array.from(model.transition)
  if (w.length !== 1 + (model.timing ? timingWidth : width) || !w.every(Number.isFinite))
    throw new Error('换键校准参数不完整')
  const { e, duration } = prepare(input, model, fft, signal)
  const read = context(input.vocal.frames, native, e.proposals.length, model.timing)
  e.transition = (i, from, to, edge) => {
    const row = read(i, from, to, edge)
    let value = w[0]!
    for (let j = 0; j < row.length; j++) value += w[j + 1]! * row[j]!
    if (!Number.isFinite(value)) throw new Error('换键校准超出数值范围')
    return value
  }
  return { e, duration }
}

export function transcribeTransition(
  input: Recording,
  model: TransitionModel,
  native: Float32Array,
  fft: Fourier,
  signal?: AbortSignal,
) {
  const { e, duration } = prepareTransition(input, model, native, fft, signal)
  return decide(input, e, duration, signal)
}
