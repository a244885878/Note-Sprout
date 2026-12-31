import { expect, it } from 'vitest'
import {
  aggregate,
  compareFrames,
  reduceVoice,
} from '../../../electron/renderer/vocals/analysis/evidence'
import type { Pitch } from '../../../electron/renderer/vocals/analysis/pitch'
import type { Phrasing } from '../../../src/library/score/phrasing'

const notes: Phrasing = Array.from({ length: 4 }, (_, i) => [80 * i, 80 * i + 80, 69, 80])
const estimates: Pitch[] = notes.map((_, index) => ({
  kind: 'pitch',
  key: 69,
  target: 69,
  index,
  measured: 6905,
  confidence: 900,
}))
const frames = Float32Array.from(
  [69, 57, 71, 0].flatMap((k) =>
    Array(5)
      .fill([k, k ? 0.88 : 0])
      .flat(),
  ),
)
it('帧只属于当前音，区分接近、八度、其他分歧和缺少证据', () => {
  const check = compareFrames(frames, notes, estimates)
  expect(check.summary).toEqual({
    frames: 20,
    usable: 15,
    notes: 4,
    close: 1,
    octave: 1,
    different: 1,
    unknown: 1,
    offset: 0,
  })
  expect(check.different).toEqual([1, 2])
  expect(check.rows.map((r) => [r.first, r.usable])).toEqual([
    [0, 5],
    [5, 5],
    [10, 5],
    [15, 0],
  ])
  expect(JSON.parse(aggregate(check.summary)).summary).toEqual(check.summary)
  expect(aggregate(check.summary)).not.toMatch(
    /index|values|measured|\.wav|\.json|name|title|voice|target/i,
  )
})
it('低置信度、有效覆盖不足和跨音滑动不能直接触发分歧', () => {
  const f = frames.slice()
  f.set([69, 0.95, 70, 0.95, 71, 0.95, 72, 0.95, 73, 0.95], 0)
  for (const j of [11, 13, 15]) f[j] = 0.1
  const adjusted = estimates.map((n, i) => (i === 2 ? { ...n, confidence: 240 } : n))
  const checked = compareFrames(f, notes, adjusted)
  expect(checked.different).toEqual([])
  expect(checked.summary.unknown).toBe(4)
})
it('两路均明显偏离原键时另列复听位置，不作为模型分歧或改谱命令', () => {
  const input = estimates.map((n, i) => (i === 1 ? { ...n, measured: 5701 } : n))
  const checked = compareFrames(frames, notes, input)
  expect(checked.offsets).toEqual([1])
  expect(checked.different).toEqual([2])
  expect(checked.summary.offset).toBe(1)
  expect(input[1]!.target).toBe(69)
})
it('拒绝非数值、残帧和错位音符信息', () => {
  expect(() => compareFrames(new Float32Array([0, NaN]), notes, estimates)).toThrow()
  expect(() => compareFrames(frames.slice(1), notes, estimates)).toThrow()
  expect(() => compareFrames(frames, notes, [...estimates].reverse())).toThrow()
})
it('人声按曲首连续下采样，最后一帧不越界，保持定值和长度', () => {
  const pcm = new Int16Array(22050 * 2 + 1).fill(8192)
  const samples = reduceVoice(pcm)
  expect(samples).toHaveLength(16000)
  expect(samples.every((x) => x === 0.25)).toBe(true)
  expect(pcm[0]).toBe(8192)
})
