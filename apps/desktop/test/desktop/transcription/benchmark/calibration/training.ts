import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Trial } from '../experiment.ts'

export function truth(dir: string): Trial {
  return JSON.parse(readFileSync(join(dir, 'trial.json'), 'utf8'))
}

export type Model = { pooled: number[]; separate: number[] }

export function fit(rows: Buffer[], target?: 'pitch'): Model
export function fit(rows: Buffer[], target: 'renewal'): number[]
export function fit(rows: Buffer[], target: 'renewal' | 'pitch' = 'pitch'): Model | number[] {
  const cwd = fileURLToPath(new URL('../../../../../../../tools/transcription/', import.meta.url))
  const input = Buffer.concat(rows)
  // 只通过管道传递选出的训练测量和本折参数，不写临时录音与权重文件。
  return JSON.parse(
    execFileSync('python3', ['-B', '-m', 'calibration.' + target, String(input.byteLength)], {
      cwd,
      input,
      timeout: 60_000,
      encoding: 'utf8',
      stdio: 'pipe',
      windowsHide: true,
    }),
  )
}
