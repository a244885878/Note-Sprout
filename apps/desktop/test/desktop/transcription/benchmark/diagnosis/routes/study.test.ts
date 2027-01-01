import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { pair } from '../../../engine/fixture'
import type { Note } from '../../alignment'
import { study } from './study'

const ref: Note[] = [
  [80, 240, 60],
  [240, 400, 60],
  [400, 620, 60],
]
const sections = [{ start: 0, end: 700, kind: 'fast' }]
const voice = () => pair(700, [{ at: 80, end: 620, key: 60 }])

it('两个起点都有键位候选也可能输给保持长音，逐条核对代价且不更改输入', () => {
  const ctx = voice()
  const original = structuredClone(ctx)
  const result = study(ctx, ref, sections)
  expect(result.totals.rapid).toMatchObject({ total: 2, intact: 0, repeated: 2 })
  expect(result.failedStarts).toBe(2)
  expect(result.items.map((row) => row.errors)).toEqual([[1], [1, 2]])
  for (const r of result.items) {
    expect(r).toMatchObject({
      covered: false,
      regular: 'ordered',
      outcome: 'ranked',
      aligned: true,
    })
    if (r.outcome === 'unreachable') throw new Error()
    expect(r.effect.recovered).toBeGreaterThan(0)
    expect(Object.values(r.parts).reduce((a, b) => a + b, 0)).toBeCloseTo(r.gap, 7)
  }
  expect(ctx).toEqual(original)
  expect(study(ctx, ref, sections)).toEqual(result)
})

it('无声时不能靠约束编出任何起音，空窗口或参照超出录音时拒绝', () => {
  const silent = pair(700)
  const rows = study(silent, ref, sections)
  expect(rows.items).toHaveLength(2)
  expect(rows.items[0]).toMatchObject({ regular: 'missingStart', outcome: 'unreachable' })
  expect(() => study(silent, ref, [])).toThrow()
  expect(() => study(silent, [[128, 1091, 63]], sections)).toThrow()
  expect(() => study(silent, ref, [{ start: 0, end: 711 }])).toThrow()
})

it('离线入口不输出文件、参照、候选路径和谱面，复核遮蔽与重复录音', () => {
  const dir = mkdtempSync(join(tmpdir(), 'sprout-transition-'))
  const main = fileURLToPath(new URL('./report.ts', import.meta.url))
  const run = (...args: string[]) =>
    execFileSync(process.execPath, [main, ...args, dir], { encoding: 'utf8', stdio: 'pipe' })
  try {
    const r = voice()
    for (const c of [r.vocal, r.mix])
      for (const [k, data] of Object.entries(c.frames))
        writeFileSync(join(dir, c.kind + '.' + k), data)
    writeFileSync(
      join(dir, 'trial.json'),
      JSON.stringify({
        reference: ref,
        sections: [{ ...sections[0], ignore: [[190, 230]] }],
        tracks: { private: ref },
      }),
    )
    const output = run('--all-pairs', '--enumerate')
    const data = JSON.parse(output)
    expect(data.results[0].totals.rapid.total).toBe(1)
    expect(data.results[0].items[0].anchors.feasible).toBeGreaterThan(0)
    expect(JSON.parse(run('--include-disputed')).results[0].totals.rapid.total).toBe(2)
    expect(output).not.toContain(dir)
    expect(output).not.toMatch(/reference|private|\[80,240,60\]|"notes"|"start"|"key"/)
    expect(() => run(dir)).toThrow()
    rmSync(join(dir, 'mix.world'))
    expect(() => run()).toThrow()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
