import { test, expect, vi, afterEach } from 'vitest'
import * as harmony from '../../src/transcribe/harmony'
import * as vowel from '../../src/transcribe/vowel'
import { sustain } from '../../src/transcribe/sustain'
import { syllables } from '../../src/transcribe/syllables'
import { leadGain } from '../../src/piano/instrument'
import { alignAttacks } from '../../src/transcribe/rhythm'
import { dynamics } from '../../src/transcribe/dynamics'
import { upperLine } from '../../src/transcribe/upperLine'
import { followPicking } from '../../src/transcribe/picking'

afterEach(() => vi.restoreAllMocks())

test('调外音有明确中心时不因几音分的偏差移动整键', () => {
  vi.spyOn(harmony, 'tonalPrior').mockReturnValue((k) => (k === 61 ? 0 : 0.4))
  const run = (value: number) =>
    syllables(
      [{ midi: 61, start: 0.2, end: 0.4 }],
      new Float32Array(80).fill(value),
      new Float32Array(80).fill(0.1),
      Float32Array.from({ length: 100 }, (_, i) => (i % 2 ? 0.69 : value)),
      120,
      new Float32Array(6400),
    )
  expect(run(61.06)[0]!.midi).toBe(61)
  expect(run(61.46)[0]!.midi).toBe(62)
})

test('滑入与上一字同音时，保留已确认的换字，不按新音重复判定', () => {
  vi.spyOn(harmony, 'tonalPrior').mockReturnValue((k) => (k === 61 ? 0 : 0.4))
  vi.spyOn(vowel, 'vowelBoundary').mockImplementation((_, midi, at) => ({
    at,
    change: at === 50 && midi === 61 ? 0.55 : 0.1,
  }))
  const notes = [
    { start: 0.1, end: 0.5, midi: 62 },
    { start: 0.5, end: 0.66, midi: 61 },
    { start: 0.66, end: 1.25, midi: 62 },
  ]
  const pitch = new Float32Array(150).fill(62).fill(61.36, 50, 66)
  const detected = Float32Array.from({ length: 190 }, (_, i) =>
    i % 2 ? 0.9 : pitch[Math.min(149, Math.floor(i * 0.8))]!,
  )
  const line = sustain(
    notes,
    120,
    new Float32Array(12000),
    new Float32Array(150).fill(0.1),
    pitch,
    detected,
  )
  expect(line.map((n) => [n.start, n.midi])).toEqual([
    [0.1, 62],
    [0.5, 62],
  ])
})

test('只校准实际音身且不在按键时反复读取采样', () => {
  const buffer = (v: number) => ({ getChannelData: vi.fn(() => new Float32Array(4800).fill(v)) })
  const hot = buffer(0.2)
  expect(leadGain(hot)).toBeCloseTo(0.86)
  const reads = hot.getChannelData.mock.calls.length
  expect(leadGain(hot)).toBeCloseTo(0.86)
  expect(hot.getChannelData).toHaveBeenCalledTimes(reads)
  expect(leadGain(buffer(0.04))).toBeCloseTo(1.12)
  expect(leadGain(buffer(0))).toBe(1)
})

test('延后提前落在辅音上的重复键，保留换气、稳定弱起与无基频的原判定', () => {
  const run = (level: number, pitched: boolean) => {
    const notes = [
      { midi: 60, start: 0, end: 0.2 },
      { midi: 60, start: 0.2, end: 0.55 },
    ]
    const levels = new Float32Array(55).fill(0.15).fill(level, 19, 30)
    alignAttacks(
      notes,
      levels,
      new Float32Array(55).fill(60),
      new Float32Array(80).fill(pitched ? 0.9 : 0),
    )
    return notes
  }
  expect(run(0.001, true).map((n) => [n.start, n.end])).toEqual([
    [0, 0.2],
    [0.28, 0.55],
  ])
  expect(run(0.09, true)[1]!.start).toBe(0.2)
  expect(run(0.001, false)[1]!.start).toBe(0.2)
})

test('句内短辅音让前一键连到新落点，真实休止不被抹掉', () => {
  const notes = [
    { midi: 60, start: 0, end: 0.2 },
    { midi: 62, start: 0.2, end: 0.5 },
  ]
  const levels = new Float32Array(50).fill(0.15).fill(0.004, 19, 25)
  alignAttacks(
    notes,
    levels,
    new Float32Array(50).fill(60).fill(62, 25),
    new Float32Array(70).fill(0.9),
  )
  expect(notes[0]!.end).toBe(0.23)
  expect(notes[1]!.start).toBe(0.23)
})

test('同一时值、整音力度相同的键，元音前段的强弱仍能控制触键', () => {
  const run = (v: number) => {
    const notes = Array.from({ length: 5 }, (_, i) => ({
      start: i * 0.4,
      end: (i + 1) * 0.4,
      midi: 60,
      velocity: 70,
    }))
    dynamics(notes, 120, 0, undefined, new Float32Array(200).fill(0.11).fill(v, 80, 98))
    return notes[2]!.velocity
  }
  expect(run(0.16)).toBeGreaterThan(run(0.06) + 8)
})

test('弦乐长音留出的空档只接回有起音且持续的实录音，单帧突刺不落键', () => {
  const bars = upperLine(24, (i) => {
    const frame = new Float64Array(107)
    if (i < 8) {
      if (i % 2 === 0) frame[80 + i] = 1
    } else {
      for (const k of [48, 51, 54, 57, 60]) frame[k] = 0.28
      frame[82] = i < 11 ? 0.8 : 0.14
      if (i === 13 || i === 14) frame[72] = 0.85
      if (i === 18) frame[76] = 0.88
    }
    return frame
  })
  const keys = bars!.flatMap((b) => b.pattern)
  expect(keys[13]).toBe(72)
  expect(keys[18]).toBe(0)
})

test('每四小节只跟一次原曲反拍，进唱和句尾不动，按键数不变', () => {
  const bars = Array.from({ length: 8 }, () => ({
    pattern: 'loop' as const,
    chorus: false,
    strum: [0, 68, -1, 50, -1, 58, -1, -1],
  }))
  const lines = bars.map(({ strum }, i) => ({
    strum,
    chorus: false,
    fourth: 0,
    fade: false,
    syncopation: { slot: 3, weight: [9, 1, 4, 2, 7, 1, 3, 9][i]! },
  }))
  followPicking(bars, { offset: 1, lines })
  expect(bars.map((b) => b.strum[3])).toEqual([50, 50, -1, 50, 50, 50, -1, 50])
  expect(bars.every((b) => b.strum.filter((v) => v > 0).length === 3)).toBe(true)
})
