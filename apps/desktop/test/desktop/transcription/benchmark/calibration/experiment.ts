import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { transcribeCalibrated } from '../../../../../electron/renderer/transcription/engine/calibration/pitch.ts'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../controls/measurement.ts'
import type { Trial } from '../experiment.ts'
import { groups } from '../sequence/groups.ts'
import { examples } from './examples.ts'

function truth(dir: string): Trial {
  return JSON.parse(readFileSync(join(dir, 'trial.json'), 'utf8'))
}

function sample(dir: string) {
  const input = recording(dir)
  const baseline = transcribe(input)
  if (!baseline.verified) throw new Error('训练对照未通过完整性检查')
  const { reference, sections } = truth(dir)
  const rows = examples(input, reference, baseline.notes, sections)
  if (!rows.length) throw new Error('录音没有可用的校准数据')
  return Buffer.from(rows.buffer)
}

type Model = { pooled: number[]; separate: number[] }

function fit(rows: Buffer[]): Model {
  const cwd = fileURLToPath(new URL('../../../../../../../tools/transcription/', import.meta.url))
  // 只通过管道传递选出的训练测量和本折参数，不写临时录音与权重文件。
  return JSON.parse(
    execFileSync('python3', ['-B', '-m', 'calibration.pitch'], {
      cwd,
      input: Buffer.concat(rows),
      encoding: 'utf8',
      stdio: 'pipe',
      windowsHide: true,
    }),
  )
}

function predict(dir: string, model: Model): Trial {
  const input = recording(dir)
  const baseline = transcribe(input)
  const pooled = transcribeCalibrated(input, model.pooled)
  const separate = transcribeCalibrated(input, model.separate)
  if (!baseline.verified || !pooled.verified || !separate.verified)
    throw new Error('测试录音未通过完整性检查')
  const { reference, sections } = truth(dir)
  return {
    reference,
    sections,
    tracks: { paired: baseline.notes, pooled: pooled.notes, separate: separate.notes },
  }
}

export function compare(args: string[]) {
  const { train, test, holdout } = groups(args)
  const data = train.map(sample)
  const locked = holdout ? fit(data) : undefined
  return test.map((dir, i) => predict(dir, locked ?? fit(data.filter((_, j) => j !== i))))
}
