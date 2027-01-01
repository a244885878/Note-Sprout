import {
  transcribeRenewal,
  type Model,
} from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribeCalibrated } from '../../../../../../electron/renderer/transcription/engine/calibration/pitch.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import type { Trial } from '../../experiment.ts'
import { groups } from '../../sequence/groups.ts'
import { examples as pairs } from '../examples.ts'
import { fit, truth } from '../training.ts'
import { examples } from './examples.ts'
import { split } from '../texture/rows.ts'

export function sample(dir: string, fft: Fourier, texture = false) {
  const input = recording(dir)
  const baseline = transcribe(input)
  if (!baseline.verified) throw new Error('训练对照未通过完整性检查')
  const { reference, sections } = truth(dir)
  const pitch = pairs(input, reference, baseline.notes, sections)
  if (!pitch.length) throw new Error('录音缺少逐键校准测量')
  const rows = examples(input, reference, sections, fft, texture)
  const signal = texture ? split(rows) : { renewal: Buffer.from(rows.buffer), texture: undefined }
  return { pitch: Buffer.from(pitch.buffer), ...signal }
}

export function learn(rows: ReturnType<typeof sample>[]): Model {
  return {
    pitch: fit(rows.map((x) => x.pitch)).separate,
    renewal: fit(
      rows.map((x) => x.renewal),
      'renewal',
    ),
  }
}

function predict(dir: string, model: Model, fft: Fourier): Trial {
  const input = recording(dir)
  const original = transcribe(input)
  const pitch = transcribeCalibrated(input, model.pitch)
  const wave = transcribeRenewal(input, model, fft)
  if (!original.verified || !pitch.verified || !wave.verified) throw new Error('整曲预测不完整')
  const { reference, sections } = truth(dir)
  return {
    reference,
    sections,
    tracks: { paired: original.notes, pitch: pitch.notes, wave: wave.notes },
  }
}

export function compare(args: string[], fft: Fourier) {
  const { train, test, holdout } = groups(args)
  const rows = train.map((dir) => sample(dir, fft))
  const fixed = holdout ? learn(rows) : undefined
  return test.map((dir, i) => predict(dir, fixed ?? learn(rows.filter((_, j) => j !== i)), fft))
}
