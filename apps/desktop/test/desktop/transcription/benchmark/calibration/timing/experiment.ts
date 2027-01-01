import { studyPrepared } from '../../diagnosis/routes/study.ts'
import {
  prepareDisagreement,
  transcribeDisagreement,
} from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/transcribe.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import type { Trial } from '../../experiment.ts'
import { groups } from '../../sequence/groups.ts'
import * as selection from '../disagreement/experiment.ts'
import { fit, truth } from '../training.ts'
import { examples } from '../transition/examples.ts'
import { measure } from '../transition/experiment.ts'

export function sample(dir: string, native: Float32Array, fft: Fourier, texture = false) {
  const base = selection.sample(dir, native, fft, texture)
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

// 帧内实验只替换最后一个对照。旧的重起系数、换键窗和测音分歧模型保持不动。
export function learnTexture(rows: ReturnType<typeof sample>[]) {
  const { timed } = learn(rows)
  const texture = fit(
    rows.map((q) => {
      if (!q.texture) throw new Error('缺少整份帧内测量')
      return q.texture
    }),
    'texture.response',
  )
  return { prior: timed, timed: { ...timed, texture } }
}

export type Review = ReturnType<typeof studyPrepared> | null

export function compare(
  args: string[],
  fft: Fourier,
  review?: (result: Review) => void,
  texture = false,
): Trial[] {
  const { train, test, holdout } = groups(args)
  if (texture && train.length - (holdout ? 0 : 1) < 2)
    throw new Error('帧内校准需要至少两份训练录音')
  const calibrate = texture ? learnTexture : learn
  const observations = train.map(measure)
  const rows = train.map((dir, i) => sample(dir, observations[i]!, fft, texture))
  const fixed = holdout ? calibrate(rows) : undefined
  return test.map((dir, i) => {
    const models = fixed ?? calibrate(rows.filter((_, j) => i !== j))
    const native = holdout ? measure(dir) : observations[i]!
    const input = recording(dir)
    const paired = transcribe(input)
    const prior = transcribeDisagreement(input, models.prior, native, fft)
    const current = transcribeDisagreement(input, models.timed, native, fft)
    if (!paired.verified || !prior.verified || !current.verified) throw new Error('整曲预测不完整')
    const { reference, sections } = truth(dir)
    if (review) {
      const fast = sections.filter((s) => s.kind === 'fast')
      if (fast.length) {
        const { e, duration } = prepareDisagreement(input, models.timed, native, fft)
        review(
          studyPrepared(e, duration, reference, fast, {
            contrast: { before: paired.notes, expected: current.notes },
          }),
        )
      } else review(null)
    }
    const tracks: Trial['tracks'] = texture
      ? { paired: paired.notes, timing: prior.notes, texture: current.notes }
      : { paired: paired.notes, selection: prior.notes, timing: current.notes }
    return { reference, sections, tracks }
  })
}
