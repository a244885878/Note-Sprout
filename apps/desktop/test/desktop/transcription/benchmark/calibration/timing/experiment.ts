import { transcribeDisagreement } from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/transcribe.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import type { Trial } from '../../experiment.ts'
import { groups } from '../../sequence/groups.ts'
import * as selection from '../disagreement/experiment.ts'
import { fit, truth } from '../training.ts'
import { examples } from '../transition/examples.ts'
import { measure } from '../transition/experiment.ts'

export function sample(dir: string, native: Float32Array, fft: Fourier) {
  const base = selection.sample(dir, native, fft)
  const { reference, sections } = truth(dir)
  const detail = examples(recording(dir), native, reference, sections, true)
  return { ...base, detail: Buffer.from(detail.buffer) }
}

// 对照只改变换键窗口。两版复用逐键、重起和分歧参数，不把新读数送给其他模型。
export function learn(rows: ReturnType<typeof sample>[]) {
  const prior = selection.learn(rows)
  const transition = fit(
    rows.map((q) => q.detail),
    'transition.timing',
  )
  return { prior, timed: { ...prior, timing: true, transition } }
}

export function compare(args: string[], fft: Fourier): Trial[] {
  const { train, test, holdout } = groups(args)
  const observations = train.map(measure)
  const rows = train.map((dir, i) => sample(dir, observations[i]!, fft))
  const fixed = holdout ? learn(rows) : undefined
  return test.map((dir, i) => {
    const models = fixed ?? learn(rows.filter((_, j) => i !== j))
    const native = holdout ? measure(dir) : observations[i]!
    const input = recording(dir)
    const paired = transcribe(input)
    const selection = transcribeDisagreement(input, models.prior, native, fft)
    const timing = transcribeDisagreement(input, models.timed, native, fft)
    if (!paired.verified || !selection.verified || !timing.verified)
      throw new Error('整曲预测不完整')
    const { reference, sections } = truth(dir)
    return {
      reference,
      sections,
      tracks: { paired: paired.notes, selection: selection.notes, timing: timing.notes },
    }
  })
}
