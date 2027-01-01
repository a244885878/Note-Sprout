import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { pair } from '../../../engine/fixture'
import type { Note } from '../../alignment'
import { gather } from '../../../../../../electron/renderer/transcription/engine/evidence/blend'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe'
import { study, studyPrepared } from './study'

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

it('以旧谱的遗漏定位找回的共用起点，一次禁用同时复核两对，不输出原谱', () => {
  const source = pair(800, [
    { at: 60, end: 240, key: 60 },
    { at: 240, end: 420, key: 64 },
    { at: 420, end: 640, key: 62 },
  ])
  const expected = transcribe(source).notes
  expect(expected).toHaveLength(3)
  const before = [expected[0]!, expected[2]!]
  const compare = (original: Note[], now: Note[]) =>
    studyPrepared(gather(source, 800), 800, expected, sections, {
      contrast: { before: original, expected: now },
    })
  const result = compare(before, expected)
  expect(result.items.map((r) => r.comparison)).toEqual([
    { ordinal: 1, was: false, excluded: [1] },
    { ordinal: 2, was: false, excluded: [1] },
  ])
  expect(result.exclusions).toHaveLength(1)
  const alt = result.exclusions![0]!
  expect(alt.effect.lost).toBe(2)
  expect(alt.gap).toBeGreaterThan(0)
  expect(result.items.every((r) => r.intact && r.covered && r.timed)).toBe(true)
  expect(JSON.stringify(result)).not.toMatch(
    /"notes"|"key"|"from"|"until"|"expected"|"reference"|"start"/,
  )
  expect(compare(expected, expected).items).toEqual([])
  expect(() => compare(expected, before)).toThrow(/重放/)
  expect(() =>
    compare(
      before,
      expected.map(([a, b, k]) => [a, b, k + 1]),
    ),
  ).toThrow(/重放/)
})

it('旧谱已连对但新路径丢失时显示原位置，不计为已找回的起点', () => {
  const input = voice()
  const contrast = { before: ref, expected: transcribe(input).notes }
  const r = studyPrepared(gather(input, 700), 700, ref, sections, { contrast })
  expect(r.items.map((q) => q.comparison?.was)).toEqual([true, true])
  expect(r.exclusions).toEqual([])
  expect(r.failedStarts).toBe(2)
})
