import { expect, it } from 'vitest'
import {
  disagreements,
  nativeFrame,
  width,
} from '../../../../../../electron/renderer/transcription/engine/calibration/disagreement/measure.ts'
import { observe } from '../../../../../../electron/renderer/transcription/engine/evidence/channel.ts'
import { keys, lowestKey } from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { pair } from '../../../engine/fixture.ts'
import { examples } from './examples.ts'

function sample(shift = 0) {
  const { vocal } = pair(1000, [{ at: 0, end: 1000, key: 64 + shift }])
  const lane = observe(vocal, 100)
  const local = new Float32Array(400)
  for (let i = 0; i < 100; i++) local.set([67 + shift, 0.8, 67 + shift, 0.9], 4 * i)
  return disagreements(vocal.frames, lane, local)
}

it('两路分歧沿用同一对键的四路时间窗，移调不改变读数', () => {
  const read = sample()
  const { first, alternative, row } = read(50)!
  expect([first, alternative]).toEqual([64, 67])
  const before = row.slice()
  expect(row).toHaveLength(37)
  expect(row[0]).toBe(3)
  expect([...row.slice(1, 5)]).toEqual([1, 0, 0, 1])
  expect(row[5]).toBeCloseTo(0.96)
  expect(row[6]).toBe(1)
  expect(row[23]).toBeCloseTo(0.8)
  expect(row[24]).toBeCloseTo(0.9)
  expect(sample(12)(50)!.row).toEqual(before)
  read(0)
  read(99)
  expect(read(50)!.row).toEqual(before)
})
it('缺测不投票，两个时钟各按强度分配支持度，复用缓冲时不残留旧音', () => {
  const row = new Float32Array(keys)
  const f = Float32Array.of(64, 0.75, 71, 0.25, 0, 0, 0, 0)
  nativeFrame(f, 0, row)
  expect(row[64 - lowestKey]).toBeCloseTo(0.75)
  expect(row[71 - lowestKey]).toBeCloseTo(0.25)
  nativeFrame(f, 1, row)
  expect(row.every((x) => x === 0)).toBe(true)
})
it('训练只读可判时段的分歧，第三键、首选相同、空测量和停唱不生成伪标签', () => {
  const r = pair(1000, [{ at: 0, end: 1000, key: 64 }])
  const f = new Float32Array(400)
  for (let i = 0; i < 100; i++) f.set([i < 10 ? 64 : 67, 1, 0, 0], 4 * i)
  const regions = [{ start: 0, end: 1000, ignore: [[200, 300] as [number, number]] }]
  const rows = examples(
    r,
    f,
    [
      [0, 400, 64],
      [400, 600, 67],
      [600, 800, 65],
    ],
    regions,
  )
  expect(rows.length).toBe(40 * (width + 1))
  const labels = [...rows.filter((_, i) => i % (width + 1) === 0)]
  expect(labels).toEqual([...Array(20).fill(0), ...Array(20).fill(1)])
  f.fill(0)
  expect(examples(r, f, [[0, 1000, 64]], regions)).toHaveLength(0)
})
