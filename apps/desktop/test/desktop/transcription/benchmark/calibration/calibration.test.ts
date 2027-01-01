import { expect, it } from 'vitest'
import {
  calibratePitch,
  transcribeCalibrated,
} from '../../../../../electron/renderer/transcription/engine/calibration/pitch.ts'
import { keys, lowestKey } from '../../../../../electron/renderer/transcription/engine/input.ts'
import { transcribe } from '../../../../../electron/renderer/transcription/engine/transcribe.ts'
import { pair } from '../../engine/fixture.ts'
import { examples } from './examples.ts'

const ref = [
  [0, 100, 61],
  [100, 240, 62],
] as const
const test = [
  [20, 150, 61],
  [160, 240, 63],
] as const
const windows = [
  {
    start: 0,
    end: 240,
    ignore: [
      [40, 80],
      [110, 130],
    ] as const,
  },
]

it('双方同键也参加学习，剔除遮蔽、单方静音和窗口外的帧', () => {
  const input = pair(280, [{ at: 0, end: 280, key: 61 }])
  const data = examples(input, [...ref], [...test], windows)
  expect(data.length).toBe((24 - 2 - 1 - 4 - 2) * 8)
  expect(data.slice(0, 4)).toEqual(data.slice(4, 8))
  expect(data[0]).toBeCloseTo(0.96)
  expect(data[1]).toBe(1)
  expect(data[4 * 8]).toBe(0)
  expect(data[4 * 8 + 4]).toBeCloseTo(0.96)
  expect(data.slice(-8).every((x) => x === 0)).toBe(true)
  expect(() => examples(input, [[1, 20, 60]], [...test], windows)).toThrow()
  expect(() => examples(input, [[0, 20, 109]], [...test], windows)).toThrow()
  expect(() => examples(input, [...ref], [...test], [{ start: 0, end: 300 }])).toThrow()
})

it('校准允许换键，同时保持逐帧原有的最高发声收益和全静音段', () => {
  const { vocal } = pair(70, [{ at: 0, end: 30, key: 61 }])
  const scores = new Float32Array(7 * keys).fill(-0.5)
  const k = 61 - lowestKey
  scores[k] = 1
  scores[k + 1] = 0.8
  const original = scores.slice()
  calibratePitch(vocal.frames, scores, [0, -0.8, 0, 0])
  expect(scores[k + 1]).toBeCloseTo(1)
  expect(scores[k]).toBeCloseTo(0.4)
  expect(scores.slice(-keys)).toEqual(original.slice(-keys))
  for (let i = 0; i < 7; i++) {
    const max = (s: Float32Array) => Math.max(...s.slice(i * keys, (i + 1) * keys))
    expect(max(scores)).toBeCloseTo(max(original), 6)
  }
})

it('零参数逐项复现对照且不污染同一份测量，拒绝无效参数和中止任务', () => {
  const r = pair(900, [
    { at: 100, end: 360, key: 65 },
    { at: 360, end: 700, key: 71 },
  ])
  const before = transcribe(r)
  expect(before.notes.length).toBeGreaterThan(0)
  expect(transcribeCalibrated(r, [0, 0, 0, 0])).toEqual(before)
  transcribeCalibrated(r, [-0.2, 0.1, -0.3, 0])
  expect(transcribe(r)).toEqual(before)
  expect(() => transcribeCalibrated(r, [0, 0, 0])).toThrow()
  expect(() => transcribeCalibrated(r, [0, Infinity, 0, 0])).toThrow()
  expect(() => transcribeCalibrated(r, [0, 0, 0, 0], AbortSignal.abort())).toThrow()
})
