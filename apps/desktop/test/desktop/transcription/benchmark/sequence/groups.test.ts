import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { groups } from './groups'

it('按整首留出，改目录、换混音或调换声道都不能复用同一份人声', () => {
  const temp = mkdtempSync(join(tmpdir(), 'notesprout-groups-'))
  function take(name: string, mix: number, vocal: number) {
    const dir = join(temp, name)
    mkdirSync(dir)
    writeFileSync(join(dir, 'mix.pcm'), Int16Array.of(mix))
    writeFileSync(join(dir, 'vocal.pcm'), Int16Array.of(vocal))
    return dir
  }
  try {
    const a = take('a', 1, 2),
      b = take('b', 3, 4)
    expect(groups([a, b])).toEqual({ train: [a, b], test: [a, b], holdout: false })
    expect(groups([a, '--holdout', b])).toEqual({ train: [a], test: [b], holdout: true })
    for (const c of [
      a,
      take('copy', 1, 2),
      take('stem', 5, 2),
      take('mix', 1, 5),
      take('swap', 2, 5),
    ]) {
      expect(() => groups([a, c])).toThrow('重复')
      expect(() => groups([a, '--holdout', c])).toThrow('重复')
    }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
})
it('拒绝分组错误和不完整对照', () => {
  for (const args of [
    [],
    ['a'],
    ['a', '--holdout'],
    ['--holdout', 'b'],
    ['a', '--holdout', '--holdout', 'b'],
  ])
    expect(() => groups(args)).toThrow()
})
