import {
  transcribeDisagreement,
  type DisagreementModel,
} from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/transcribe.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribeTransition } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/transcribe.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import type { Trial } from '../../experiment.ts'
import { groups } from '../../sequence/groups.ts'
import { fit, truth } from '../training.ts'
import * as change from '../transition/experiment.ts'
import { examples } from './examples.ts'

export function sample(dir: string, native: Float32Array, fft: Fourier, texture = false) {
  const base = change.sample(dir, native, fft, texture)
  const { reference, sections } = truth(dir)
  const rows = examples(recording(dir), native, reference, sections)
  return { ...base, disagreement: Buffer.from(rows.buffer) }
}

export function learn(rows: ReturnType<typeof sample>[]): DisagreementModel {
  return {
    ...change.learn(rows),
    disagreement: fit(
      rows.map((q) => q.disagreement),
      'disagreement.interval',
    ),
  }
}

function predict(dir: string, native: Float32Array, model: DisagreementModel, fft: Fourier): Trial {
  const input = recording(dir)
  const paired = transcribe(input)
  const prior = transcribeTransition(input, model, native, fft)
  const selection = transcribeDisagreement(input, model, native, fft)
  if (!paired.verified || !prior.verified || !selection.verified) throw new Error('整曲预测不完整')
  const { reference, sections } = truth(dir)
  return {
    reference,
    sections,
    tracks: { paired: paired.notes, change: prior.notes, selection: selection.notes },
  }
}

export function compare(args: string[], fft: Fourier) {
  const { train, test, holdout } = groups(args)
  const observations = train.map(change.measure)
  const rows = train.map((dir, i) => sample(dir, observations[i]!, fft))
  const fixed = holdout ? learn(rows) : undefined
  return test.map((dir, i) =>
    predict(
      dir,
      holdout ? change.measure(dir) : observations[i]!,
      fixed ?? learn(rows.filter((_, j) => i !== j)),
      fft,
    ),
  )
}
