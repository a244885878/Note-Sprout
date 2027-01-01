import { transcribeDisagreement } from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/transcribe.ts'
import { transcribeRenewal } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import { transcribeTransition } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/transcribe.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import type { Recording } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import { groups } from '../../sequence/groups.ts'
import { truth } from '../training.ts'
import { learn, sample } from '../renewal/experiment.ts'
import * as change from '../transition/experiment.ts'
import * as selection from '../disagreement/experiment.ts'
import * as timing from '../timing/experiment.ts'
import { folds } from './folds.ts'
import { stability } from './compare.ts'

type Mode = 'renewal' | 'transition' | 'disagreement' | 'timing' | 'texture'
function predictions(train: string[], fft: Fourier, mode: Mode) {
  if (mode === 'timing' || mode === 'texture') {
    const texture = mode === 'texture'
    if (texture && train.length < 4) throw new Error('帧内两两留出需要至少四份录音')
    const calibrate = texture ? timing.learnTexture : timing.learn
    const measurements = train.map(change.measure)
    const models = folds(
      train.map((dir, i) => timing.sample(dir, measurements[i]!, fft, texture)),
      (rows) => calibrate(rows).timed,
    )
    return (input: Recording, i: number) =>
      models[i]!.map((model) => transcribeDisagreement(input, model, measurements[i]!, fft))
  }
  if (mode === 'disagreement') {
    const measurements = train.map(change.measure)
    const models = folds(
      train.map((dir, i) => selection.sample(dir, measurements[i]!, fft)),
      selection.learn,
    )
    return (input: Recording, i: number) =>
      models[i]!.map((model) => transcribeDisagreement(input, model, measurements[i]!, fft))
  }
  if (mode === 'transition') {
    const measurements = train.map(change.measure)
    const models = folds(
      train.map((dir, i) => change.sample(dir, measurements[i]!, fft)),
      change.learn,
    )
    return (input: Recording, i: number) =>
      models[i]!.map((model) => transcribeTransition(input, model, measurements[i]!, fft))
  }
  const models = folds(
    train.map((dir) => sample(dir, fft)),
    learn,
  )
  return (input: Recording, i: number) =>
    models[i]!.map((model) => transcribeRenewal(input, model, fft))
}

try {
  const option = process.argv[2]
  const modes = new Map<string, Mode>([
    ['--transition', 'transition'],
    ['--disagreement', 'disagreement'],
    ['--timing', 'timing'],
    ['--texture', 'texture'],
  ])
  const mode = (option && modes.get(option)) || 'renewal'
  const { train, holdout } = groups(process.argv.slice(mode === 'renewal' ? 2 : 3))
  if (holdout || train.length < 3) throw new Error('请只传入参与交叉复测的完整录音组')
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const predict = predictions(train, fft, mode)
  const rows = train.map((dir, i) => {
    const input = recording(dir)
    const original = transcribe(input)
    const takes = predict(input, i)
    if (!original.verified || takes.some((q) => !q.verified)) throw new Error('预测不完整')
    const { reference, sections } = truth(dir)
    const dense = sections.filter((s) => s.kind === 'fast')
    const compare = (windows: typeof dense) =>
      stability(
        reference,
        windows,
        original.notes,
        takes.map((q) => q.notes),
      )
    return {
      number: i + 1,
      trusted: compare(dense),
      all: compare(dense.map((s) => ({ ...s, ignore: [] }))),
    }
  })
  process.stdout.write(
    JSON.stringify({ pairs: (train.length * (train.length - 1)) / 2, rows }) + '\n',
  )
} catch {
  console.error('交叉复测未完成，请检查录音分组、测量和训练环境。')
  process.exitCode = 1
}
