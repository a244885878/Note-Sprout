import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { pair } from '../../engine/fixture.ts'

it('离线入口在同一帧上运行五组对照，缺测时不可返回部分结果', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sprout-evidence-'))
  const main = fileURLToPath(new URL('./report.ts', import.meta.url))
  const run = () => execFileSync(process.execPath, [main, dir], { encoding: 'utf8', stdio: 'pipe' })
  try {
    const r = pair(700, [{ at: 80, end: 600, key: 64 }])
    for (const c of [r.vocal, r.mix]) {
      for (const [k, data] of Object.entries(c.frames))
        writeFileSync(join(dir, c.kind + '.' + k), data)
    }
    const reference = [[80, 600, 64]]
    const sections = [{ start: 0, end: 700, kind: 'sample' }]
    const save = (tracks: object) =>
      writeFileSync(join(dir, 'trial.json'), JSON.stringify({ reference, sections, tracks }))
    save({ baseline: reference })
    const raw = run()
    expect(raw).not.toContain(dir)
    const { rows, diagnosis } = JSON.parse(raw)
    expect(rows).toHaveLength(6 * 2 * 2 * 3)
    expect(Object.keys(diagnosis[0].extra).sort()).toEqual([
      'baseline',
      'local',
      'mix',
      'paired',
      'unrelated',
      'vocal',
    ])
    expect(diagnosis[0].extra.paired.timing.hits).toBe(1)
    expect(diagnosis[0].crossed.paired.all.pitch.baseline.correct).toBe(1)
    expect(diagnosis[0].crossed.paired.fast.expected).toBe(0)
    expect(diagnosis[0].opportunities.hits).toBe(1)
    expect(raw).not.toContain(JSON.stringify(reference))
    save({ paired: reference })
    expect(run).toThrow()
    save({ baseline: reference })
    rmSync(join(dir, 'mix.polyphony'))
    expect(run).toThrow()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
