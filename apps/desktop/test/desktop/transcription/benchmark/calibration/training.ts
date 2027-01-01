import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Trial } from '../experiment.ts'

export function truth(dir: string): Trial {
  return JSON.parse(readFileSync(join(dir, 'trial.json'), 'utf8'))
}

export type Model = { pooled: number[]; separate: number[] }

type Adjustment =
  | 'renewal'
  | 'transition.choice'
  | 'transition.timing'
  | 'disagreement.interval'
  | 'texture.response'

export function run(
  target: Adjustment | 'pitch' | 'transition.praat',
  input: Buffer,
  size = input.byteLength,
) {
  const cwd = fileURLToPath(new URL('../../../../../../../tools/transcription/', import.meta.url))
  // 参数与测量仅在本机管道内流动。最长六分钟，每 10 ms 返回四个单精度数。
  return execFileSync('python3', ['-B', '-m', 'calibration.' + target, String(size)], {
    cwd,
    input,
    timeout: 60_000,
    maxBuffer: 1024 * 1024,
    stdio: 'pipe',
    windowsHide: true,
  })
}

export function fit(rows: Buffer[], target?: 'pitch'): Model
export function fit(rows: Buffer[], target: Adjustment): number[]
export function fit(rows: Buffer[], target: Adjustment | 'pitch' = 'pitch'): Model | number[] {
  return JSON.parse(run(target, Buffer.concat(rows)).toString('utf8'))
}
