import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribeRenewal } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import {
  transcribeTransition,
  type TransitionModel,
} from '../../../../../../electron/renderer/transcription/engine/calibration/transition/transcribe.ts'
import { validateNative } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/context.ts'
import {
  checkRecording,
  tick,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import type { Trial } from '../../experiment.ts'
import { groups } from '../../sequence/groups.ts'
import { learn as original, sample as waveform } from '../renewal/experiment.ts'
import { fit, run, truth } from '../training.ts'
import { examples } from './examples.ts'

/** 测音子进程只能读到该录音的分轨 PCM。没有目录、候选、歌词或标注。 */
export function measure(dir: string) {
  const input = recording(dir)
  const duration = checkRecording(input)
  const pcm = input.vocal.frames.pcm
  const buffer = run(
    'transition.praat',
    Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength),
    pcm.length,
  )
  const native = new Float32Array(Uint8Array.from(buffer).buffer)
  validateNative(native, Math.ceil(duration / tick))
  return native
}

export function sample(dir: string, native: Float32Array, fft: Fourier, texture = false) {
  const base = waveform(dir, fft, texture)
  const { reference, sections } = truth(dir)
  const rows = examples(recording(dir), native, reference, sections)
  return { ...base, transition: Buffer.from(rows.buffer) }
}

export function learn(rows: ReturnType<typeof sample>[]): TransitionModel {
  return {
    ...original(rows),
    transition: fit(
      rows.map((t) => t.transition),
      'transition.choice',
    ),
  }
}

export function predict(
  dir: string,
  native: Float32Array,
  model: TransitionModel,
  fft: Fourier,
): Trial {
  const input = recording(dir)
  const paired = transcribe(input)
  const wave = transcribeRenewal(input, model, fft)
  const change = transcribeTransition(input, model, native, fft)
  if (!paired.verified || !wave.verified || !change.verified) throw new Error('整曲预测不完整')
  const { reference, sections } = truth(dir)
  return {
    reference,
    sections,
    tracks: { paired: paired.notes, wave: wave.notes, change: change.notes },
  }
}

export function compare(args: string[], fft: Fourier) {
  const { train, test, holdout } = groups(args)
  const observations = train.map(measure)
  const rows = train.map((dir, i) => sample(dir, observations[i]!, fft))
  const fixed = holdout ? learn(rows) : undefined
  return test.map((dir, i) =>
    predict(
      dir,
      holdout ? measure(dir) : observations[i]!,
      fixed ?? learn(rows.filter((_, j) => i !== j)),
      fft,
    ),
  )
}
