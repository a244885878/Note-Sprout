import { join } from 'node:path'
import { transcribeDisagreement } from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/transcribe.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import type { Recording } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { checkDistinct, recording } from '../../controls/measurement.ts'
import { groups } from '../../sequence/groups.ts'
import type { Trial } from '../../experiment.ts'
import { truth } from '../training.ts'
import { learnTexture, sample } from '../timing/experiment.ts'
import { measure } from '../transition/experiment.ts'
import { restore, verifyShift } from './origin.ts'

export const directions = ['earlier', 'later'] as const
export const variants = ['paired', 'timing', 'texture'] as const

// 三次推理共用一折参数。只把原始录音送入训练，两个偏移目录完全不读取标注。
export function compare(args: string[], fft: Fourier): Trial[] {
  const { train, test, holdout } = groups(args)
  if (train.length < (holdout ? 2 : 3)) throw new Error('需要至少两份独立训练录音')
  checkDistinct([
    ...train,
    ...(holdout ? test : []),
    ...test.flatMap((dir) => directions.map((d) => join(dir, d))),
  ])
  const native = train.map(measure)
  const rows = train.map((dir, i) => sample(dir, native[i]!, fft, true))
  const fixed = holdout ? learnTexture(rows) : undefined
  return test.map((dir, i) => {
    const model = fixed ?? learnTexture(rows.filter((_, j) => j !== i))
    const original = recording(dir)
    function predict(input: Recording, observations: Float32Array) {
      const paired = transcribe(input)
      const timing = transcribeDisagreement(input, model.prior, observations, fft)
      const texture = transcribeDisagreement(input, model.timed, observations, fft)
      if (!paired.verified || !timing.verified || !texture.verified)
        throw new Error('整曲预测未通过核验')
      return { paired: paired.notes, timing: timing.notes, texture: texture.notes }
    }
    const tracks: Trial['tracks'] = predict(original, holdout ? measure(dir) : native[i]!)
    for (const direction of directions) {
      const folder = join(dir, direction)
      const input = recording(folder)
      for (const lane of ['mix', 'vocal'] as const)
        verifyShift(original[lane].frames.pcm, input[lane].frames.pcm, direction)
      const predictions = predict(input, measure(folder))
      for (const variant of variants) {
        const key = direction + '.' + variant
        tracks[key] = predictions[variant]
        tracks[key + '.aligned'] = restore(predictions[variant], direction)
      }
    }
    const { reference, sections } = truth(dir)
    return { reference, sections: sections.filter((s) => s.kind === 'fast'), tracks }
  })
}
