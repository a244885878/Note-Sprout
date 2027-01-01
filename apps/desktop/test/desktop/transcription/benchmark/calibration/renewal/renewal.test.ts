import { expect, it } from 'vitest'
import {
  begin,
  type Start,
} from '../../../../../../electron/renderer/transcription/engine/decoder/score.ts'
import { width } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import { transcribeRenewal } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import { transcribe } from '../../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { pair } from '../../../engine/fixture.ts'
import { examples } from './examples.ts'

const engine = 'demucs-web/fft'
const { fft } = await import(/* @vite-ignore */ engine)
const pulse = { at: 0, end: 900, key: 62 }

it('额外信息只在同键竞争时生效，休止和换键费用不变', () => {
  const edge = { repeat: 0.4, onset: 0.6, detached: false }
  const left: Start = { at: 1, edge, fee: 1, value: 10, previous: undefined }
  const rest = { value: 0, last: undefined }
  const paths = [{ last: { key: 62, start: left, end: 30 }, value: 20 }]
  const delta = { ...edge, renewal: 2 }
  const hold = begin(paths, rest, 62, 30, edge)
  const next = begin(paths, rest, 62, 30, delta)
  expect(next.value - hold.value).toBeCloseTo(2)
  expect(hold.fee - next.fee).toBeCloseTo(2)
  expect(begin(paths, rest, 63, 30, delta).fee).toBe(begin(paths, rest, 63, 30, edge).fee)
  expect(begin([], rest, 62, 30, delta).fee).toBe(begin([], rest, 62, 30, edge).fee)
  expect(begin(paths, rest, 62, 31, delta).fee).toBe(begin(paths, rest, 62, 31, edge).fee)
})

it('遮蔽区与未知左边界不会产生训练正例，相邻窗口连续计入一个起音', () => {
  const input = pair(1000, [pulse])
  const examplesAt = (a: number, b: number) =>
    examples(
      input,
      [
        [0, 300, 62],
        [300, 590, 62],
        [590, 850, 62],
      ],
      [
        { start: 0, end: 300 },
        { start: 300, end: 850, ignore: [[a, b]] },
      ],
      fft,
    )
  const hits = (data: Float32Array) =>
    data.filter((_, i) => i % (width + 1) === 0).reduce((s, x) => s + x, 0)
  expect(hits(examplesAt(430, 530))).toBe(2)
  expect(hits(examplesAt(430, 590))).toBe(1)
  expect(hits(examplesAt(300, 630))).toBe(0)
  expect(() =>
    examples(input, [[0, 300, 62]], [{ start: 0, end: 300, ignore: [[0, 300]] }], fft),
  ).toThrow()
})

it('零校准复现候选四，拒绝损坏参数、缺测和中止，不改写原录音', () => {
  const r = pair(1000, [pulse])
  const zero = { pitch: [0, 0, 0, 0], renewal: new Array<number>(width + 1).fill(0) }
  const expected = transcribe(r)
  const copy = r.vocal.frames.pcm.slice()
  expect(transcribeRenewal(r, zero, fft)).toEqual(expected)
  expect(r.vocal.frames.pcm).toEqual(copy)
  expect(() => transcribeRenewal(r, { ...zero, renewal: [0.1] }, fft)).toThrow()
  expect(() => transcribeRenewal(r, zero, fft, AbortSignal.abort())).toThrow()
  zero.renewal[5] = NaN
  expect(() => transcribeRenewal(r, zero, fft)).toThrow()
  zero.renewal[5] = 0
  r.vocal.frames.world = new Int32Array()
  expect(() => transcribeRenewal(r, zero, fft)).toThrow()
})
