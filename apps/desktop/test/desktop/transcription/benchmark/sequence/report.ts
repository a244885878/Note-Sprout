import { execFileSync } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { type Sources } from '../../../../../electron/renderer/transcription/engine/sequence/observations.ts'
import { transcribeSequence } from '../../../../../electron/renderer/transcription/engine/sequence/transcribe.ts'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { recording } from '../controls/measurement.ts'
import { evaluate, type Trial } from '../experiment.ts'
import { examples } from './examples.ts'
import { groups } from './groups.ts'

function truth(dir: string): Trial {
  return JSON.parse(readFileSync(join(dir, 'trial.json'), 'utf8'))
}

function sample(dir: string, source: Sources, file: string) {
  const input = recording(dir)
  const { reference, sections } = truth(dir)
  const fd = openSync(file, 'wx', 0o600)
  try {
    examples(input, source, reference, sections, (values) => {
      if (writeSync(fd, values) !== values.byteLength) throw new Error('样本写入不完整')
    })
  } finally {
    closeSync(fd)
  }
}

function infer(dir: string, model: unknown): Trial {
  const input = recording(dir)
  const result = transcribeSequence(input, model)
  const baseline = transcribe(input)
  if (!baseline.verified) throw new Error('对照版本未能完整处理输入')
  // 预测结束以后才读取测试标注，绝不按参照片段截取或修正输入。
  const { reference, sections } = truth(dir)
  return { reference, sections, tracks: { sequence: result.notes, paired: baseline.notes } }
}

function run(source: string, args: string[], temp: string) {
  if (source !== 'vocal' && source !== 'paired') throw new Error('未知测量组合')
  const { train, test, holdout } = groups(args)
  const rows = train.map((dir, i) => {
    const file = join(temp, i + '.rows')
    sample(dir, source, file)
    return file
  })
  const base = fileURLToPath(new URL('../../../../../../../tools/transcription/', import.meta.url))
  function fit(exclude: number): unknown {
    const file = join(temp, exclude + '.json')
    const inputs = rows.filter((_, index) => index !== exclude)
    execFileSync('python3', ['-B', '-m', 'sequence.fit', file, ...inputs], {
      cwd: base,
      stdio: 'pipe',
      windowsHide: true,
      env: { ...process.env, NUMBA_CACHE_DIR: temp },
    })
    return JSON.parse(readFileSync(file, 'utf8'))
  }
  const locked = holdout ? fit(-1) : undefined
  return evaluate(test.map((dir, i) => infer(dir, holdout ? locked : fit(i))))
}

const temp = mkdtempSync(join(tmpdir(), 'notesprout-sequence-'))
try {
  const result = run(process.argv[2] ?? '', process.argv.slice(3), temp)
  process.stdout.write(JSON.stringify(result) + '\n')
} catch {
  console.error('整句学习对照不完整，请核验训练与测试分组、标注、测量及离线依赖。')
  process.exitCode = 1
} finally {
  rmSync(temp, { recursive: true, force: true })
}
