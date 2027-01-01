import { expect, it } from 'vitest'
import { width } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/context.ts'
import { transcribeTransition } from '../../../../../../electron/renderer/transcription/engine/calibration/transition/transcribe.ts'
import { width as onset } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/measure.ts'
import type { Fourier } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/phase.ts'
import { transcribeRenewal } from '../../../../../../electron/renderer/transcription/engine/calibration/renewal/transcribe.ts'
import {
  begin,
  type Start,
} from '../../../../../../electron/renderer/transcription/engine/decoder/score.ts'
import { pair } from '../../../engine/fixture.ts'
import { examples } from './examples.ts'

const engine = 'demucs-web/fft'
const { fft }: { fft: Fourier } = await import(/* @vite-ignore */ engine)
const input = () =>
  pair(1000, [
    { at: 0, end: 500, key: 62 },
    { at: 500, end: 960, key: 65 },
  ])
const local = new Float32Array(400)

it('换键只能改变无间隔的异键转接，保持、重起和休止不接受同一奖励', () => {
  const edge = { repeat: 0.1, onset: 0.7, detached: false }
  const left: Start = { at: 3, value: 10, previous: undefined, fee: 1, edge }
  const paths = [{ value: 40, last: { start: left, key: 62, end: 50 } }]
  const rest = { value: 0, last: undefined }
  const calls: number[][] = []
  const transition = (i: number, from: number, to: number) => {
    calls.push([i, from, to])
    return 2
  }
  for (const [key, i] of [
    [62, 50],
    [65, 51],
    [65, 50],
  ] as const) {
    const a = begin(paths, rest, key, i, edge)
    const b = begin(paths, rest, key, i, edge, undefined, transition)
    expect(b.value - a.value).toBeCloseTo(key === 65 && i === 50 ? 2 : 0)
  }
  expect(begin([], rest, 65, 50, edge, undefined, transition)).toEqual(
    begin([], rest, 65, 50, edge),
  )
  expect(calls).toEqual([[50, 62, 65]])
})

it('两个窗口直接相接可以计入换键，遮蔽或无权判断前音时不得生成标签', () => {
  const read = (a: number, b: number) =>
    examples(
      input(),
      local,
      [
        [0, 500, 62],
        [500, 960, 65],
      ],
      [
        { start: 0, end: a },
        { start: b, end: 960 },
      ],
    )
  const positive = (data: Float32Array) =>
    data.filter((v, i) => i % (width + 2) === 1 && v === 1).length
  expect(positive(read(500, 500))).toBe(1)
  expect(positive(read(490, 500))).toBe(0)
  expect(positive(read(500, 510))).toBe(0)
  expect(() =>
    examples(
      input(),
      local,
      [
        [490, 500, 62],
        [500, 510, 100],
      ],
      [{ start: 490, end: 510 }],
    ),
  ).toThrow()
})

it('零换键增量复现旧路径，不写回音高输入，拒绝错误参数和用户取消', () => {
  const r = input()
  const model = {
    pitch: [0, 0, 0, 0],
    renewal: Array<number>(onset + 1).fill(0),
    transition: Array<number>(width + 1).fill(0),
  }
  const before = r.vocal.frames.swift.slice()
  expect(transcribeTransition(r, model, local, fft)).toEqual(transcribeRenewal(r, model, fft))
  expect(r.vocal.frames.swift).toEqual(before)
  expect(() => transcribeTransition(r, model, local, fft, AbortSignal.abort())).toThrow()
  expect(() => transcribeTransition(r, model, local.subarray(1), fft)).toThrow()
  expect(() => transcribeTransition(r, { ...model, transition: [] }, local, fft)).toThrow()
  model.transition[2] = NaN
  expect(() => transcribeTransition(r, model, local, fft)).toThrow()
})
