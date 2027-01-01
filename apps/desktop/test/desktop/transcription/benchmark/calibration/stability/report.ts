import { transcribeRenewal } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../../controls/measurement.ts'
import { groups } from '../../sequence/groups.ts'
import { truth } from '../training.ts'
import { learn, sample } from '../renewal/experiment.ts'
import { folds } from './folds.ts'
import { stability } from './compare.ts'

try {
  const { train, holdout } = groups(process.argv.slice(2))
  if (holdout || train.length < 3) throw new Error('请只传入参与交叉复测的完整录音组')
  const engine = 'demucs-web/fft'
  const { fft } = await import(/* @vite-ignore */ engine)
  const models = folds(
    train.map((dir) => sample(dir, fft)),
    learn,
  )
  const rows = train.map((dir, i) => {
    const input = recording(dir)
    const original = transcribe(input)
    const takes = models[i]!.map((model) => transcribeRenewal(input, model, fft))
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
