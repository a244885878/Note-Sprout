import { test, expect, vi, afterEach } from 'vitest'
import * as harmony from '../../../src/transcribe/arrangement/harmony'
import * as vowel from '../../../src/transcribe/vocal/vowel'
import type { Expression } from '../../../src/library/score/expression'
import { sustain } from '../../../src/transcribe/instrument/sustain'
import { syllables } from '../../../src/transcribe/vocal/syllables'
import { leadGain } from '../../../src/piano/tones/instrument'
import { alignAttacks, alignVowelOnsets } from '../../../src/transcribe/rhythm/rhythm'
import { pianoAccents } from '../../../src/transcribe/arrangement/pianoAccents'
import { backingLevel, dynamics, shapeGlides } from '../../../src/transcribe/arrangement/dynamics'
import { settleVowels } from '../../../src/transcribe/vocal/nuclei'
import type { Onset } from '../../../src/transcribe/pitch/pitch'
import { upperLine } from '../../../src/transcribe/layers/upperLine'
import { followPicking } from '../../../src/transcribe/instrument/picking'

afterEach(() => vi.restoreAllMocks())

test('连唱交界只测原声的短暂衰减，跳过弱串音、休止和短音', () => {
  const read = (gain: number, midi = 60, start = 0.2, seconds = 0.2, level = 0.2) => {
    const notes = [
      { midi: 60, start: 0, end: 0.2, velocity: 71 },
      { midi, start, end: start + seconds, velocity: 69 },
    ]
    const voice = new Float32Array(4000)
    for (let i = 0; i < voice.length; i += 8)
      voice[i] = level * (Math.abs(i - 1600) <= 160 ? gain : 1)
    const curves: Expression[] = notes.map(() => ({
      step: 0.01,
      levels: [1],
      cents: [0],
      brightness: [45],
    }))
    pianoAccents(notes, curves, voice)
    expect(curves[1]!.pianoDipDb).toBeUndefined()
    return curves[0]!.pianoDipDb
  }
  expect(read(1)).toBe(0)
  expect(read(0.5)).toBeCloseTo(6, 1)
  expect(read(0)).toBe(30)
  expect(read(0, 61)).toBe(30)
  expect(read(0.5, 67)).toBeCloseTo(6, 1)
  expect(read(0, 60, 0.23)).toBeUndefined()
  expect(read(0, 60, 0.2, 0.1)).toBeUndefined()
  expect(read(0, 60, 0.2, 0.2, 0.001)).toBeUndefined()
})

test('钢琴重音按相邻字头微调，连续同音不硬加重拍，换气后独立处理', () => {
  const run = (levels: number[], delay = 0, velocity = 70) => {
    const notes = levels.map((_, i) => {
      const start = i * 0.2 + (i > 0 ? delay : 0)
      return { start, end: start + 0.2, velocity, midi: 60 }
    })
    const before = structuredClone(notes)
    const voice = new Float32Array(8000)
    const curves: Expression[] = notes.map((n, i) => {
      // 以短脉冲测强弱，恒定的直流电平会被起音分析的高通滤掉。
      for (let j = Math.round(n.start * 8000); j < Math.round(n.end * 8000); j += 32)
        voice[j] = levels[i]!
      return {
        step: 0.01,
        levels: Array<number>(20).fill(1),
        cents: Array<number>(20).fill(0),
        brightness: Array<number>(20).fill(45),
      }
    })
    pianoAccents(notes, curves, voice)
    expect(notes).toEqual(before)
    return curves.map((c) => c.pianoAccentDb ?? 0)
  }
  expect(run([0.4, 0.4, 0.4])).toEqual([0, 0, 0])
  const [left, middle, right] = run([0.2, 0.8, 0.2])
  expect(middle).toBe(1.8)
  expect(left).toBe(right)
  expect(left).toBeLessThan(0)
  expect(left).toBeGreaterThanOrEqual(-1.8)
  expect(run([0.2, 0.8], 0.18)).toEqual([0, 0])
  expect(run([0, 0.8])).toEqual([0, 0])
  expect(run([0.2, 0.8], 0, 44)[0]).toBeGreaterThan(-0.5)
})

test('短促的字头不压过持续重音，同键再击优先对齐相邻元音', () => {
  function contrast(frames: number, key = 60) {
    const notes = [
      { start: 0, end: 0.2, velocity: 70, midi: 60 },
      { start: 0.2, end: 0.4, velocity: 70, midi: key },
    ]
    const voice = new Float32Array(3200)
    for (let j = 0; j < voice.length; j += 16)
      voice[j] = j >= 1680 && j < 1680 + 80 * frames ? 0.3 : 0.24
    const curves: Expression[] = notes.map(() => ({
      step: 0.01,
      levels: [1],
      cents: [0],
      brightness: [45],
    }))
    pianoAccents(notes, curves, voice)
    return curves[1]!.pianoAccentDb ?? 0
  }
  expect(contrast(1)).toBeLessThanOrEqual(0.1)
  expect(contrast(13)).toBeGreaterThan(1)
  expect(contrast(13)).toBeGreaterThan(contrast(13, 62))
})

test('元音起点只收回辅音里的预留时间，不切掉弱起、短音或把换气补满', () => {
  const levels = new Float32Array(60).fill(0.04).fill(0.14, 23)
  const pitch = new Float32Array(60).fill(62, 23)
  const frames = new Float32Array(80)
  for (let i = 14; i < 40; i++) frames.set([62, 0.9], i * 2)
  function start(previousEnd: number, detected = frames, line = pitch, end = 0.48) {
    const notes = [
      { start: 0, end: previousEnd, midi: 60 },
      { start: 0.2, end, midi: 62 },
    ]
    alignVowelOnsets(notes, levels, line, detected)
    return [notes[0]!.end, notes[1]!.start]
  }
  expect(start(0.2)).toEqual([0.22, 0.22])
  expect(start(0.15)).toEqual([0.15, 0.22])
  expect(start(0.2, frames, pitch.slice().fill(62, 20))).toEqual([0.2, 0.2])
  expect(start(0.2, frames, pitch, 0.3)).toEqual([0.2, 0.2])
  const scoop = frames.slice()
  scoop.set([59, 0.94], 26)
  expect(start(0.12, scoop)).toEqual([0.12, 0.2])
  // 10 毫秒分析帧可能连续两次读到同一条检测值。一次偶然命中不够。
  const transient = new Float32Array(80)
  transient.set([62, 0.97], 30)
  expect(start(0.2, transient)).toEqual([0.2, 0.2])
})

test('一口气滑进长音时轻带短音，分开唱、重新发力或转向时保持原力度', () => {
  const slide = (direction: number, gap = 0, level = 1, jump = false, step = 0.01) => {
    const notes = [
      { start: 0.1, end: 0.25, midi: 60, velocity: 76 },
      { start: 0.25 + gap, end: 0.68, midi: 60 + direction * 2, velocity: 77 },
    ]
    const curves = [
      [0, 15, 36, 55, 77],
      [-78, -52, -31, -12, 0],
    ].map((points) => ({
      step,
      levels: [1, 1, level, 1, 1],
      cents: points.map((v) => (jump ? 0 : direction * v)),
    }))
    shapeGlides(notes, curves, 120)
    return notes
  }
  for (const direction of [-1, 1]) {
    expect(slide(direction)).toEqual([
      { start: 0.1, end: 0.25, midi: 60, velocity: 68 },
      { start: 0.25, end: 0.68, midi: 60 + direction * 2, velocity: 77 },
    ])
    expect(slide(direction, 0.06)[0]!.velocity).toBe(76)
    expect(slide(direction, 0, 0.44)[0]!.velocity).toBe(76)
    expect(slide(direction, 0, 1, true)[0]!.velocity).toBe(76)
    expect(slide(direction, 0, 1, false, 0.04)[0]!.velocity).toBe(76)
  }
  expect(slide(0)[0]!.velocity).toBe(76)
})

test('同一字的上行滑音不重敲落点，渐强、换元音和低置信度时不压低第二键', () => {
  const color = vi.spyOn(vowel, 'glideColor').mockReturnValue(0.2)
  const expression = [
    [0, 15, 36, 55, 77],
    [-78, -52, -31, -12, 0],
  ].map((cents) => ({ cents, levels: [1, 1, 1, 1, 1], step: 0.01 }))
  function touch(rise = 1, confidence = 0.95) {
    const notes = [
      { start: 0.1, end: 0.25, midi: 60, velocity: 76 },
      { start: 0.25, end: 0.68, midi: 62, velocity: 77 },
    ]
    const levels = new Float32Array(80).fill(0.1).fill(0.1 * rise, 25)
    const detected = Float32Array.from({ length: 100 }, (_, i) =>
      i % 2 ? confidence : Math.max(60, Math.min(62, 61 + (i - 32) * 0.18)),
    )
    shapeGlides(notes, expression, 120, { levels, detected, voice: new Float32Array(6400) })
    return notes.map((n) => n.velocity)
  }
  expect(touch()).toEqual([72, 65])
  expect(touch(2)).toEqual([68, 77])
  expect(touch(1, 0.4)).toEqual([68, 77])
  color.mockReturnValue(0.6)
  expect(touch()).toEqual([68, 77])
})

test('长元音换键只调整钢琴的重音，气口、跳进和真实渐强保留原样', () => {
  const color = vi.spyOn(vowel, 'glideColor').mockReturnValue(0.24)
  function play({ interval = 2, pause = 0, growth = 1, confidence = 0.9, breath = false } = {}) {
    const notes = [
      { start: 0.1, end: 0.7 - pause, midi: 60, velocity: 72 },
      { start: 0.7, end: 1, midi: 60 + interval, velocity: 72 },
    ]
    const before = structuredClone(notes)
    const curves: Expression[] = notes.map(() => ({ cents: [], levels: [], step: 0.01 }))
    const levels = new Float32Array(100).fill(0.1).fill(0.1 * growth, 70)
    if (breath) levels.fill(0.01, 68, 72)
    const detected = Float32Array.from({ length: 128 }, (_, i) =>
      i % 2 ? confidence : 60 + interval * Math.min(1, Math.max(0, (i - 80) / 16)),
    )
    shapeGlides(notes, curves, 120, { levels, detected, voice: new Float32Array(8000) })
    expect(notes).toEqual(before)
    expect(curves[0]!.pianoJoinDb).toBeUndefined()
    return curves[1]!.pianoJoinDb
  }
  expect(play()).toBeCloseTo(3.7)
  expect(play({ interval: -2, growth: 0.6 })).toBe(4)
  expect(play({ growth: 2 })).toBeUndefined()
  expect(play({ interval: 0 })).toBeUndefined()
  expect(play({ interval: 5 })).toBeUndefined()
  expect(play({ pause: 0.07 })).toBeUndefined()
  expect(play({ confidence: 0.2 })).toBeUndefined()
  expect(play({ breath: true })).toBeUndefined()
  color.mockReturnValue(0.6)
  expect(play()).toBeUndefined()
})

test('旧曲恢复时混合伴奏只算一次，估算音量不修改采样或跟着一个鼓点跳动', () => {
  const buffer = new Float32Array(32000)
  buffer[2400] = 0.9
  for (let i = 16000; i < buffer.length; i++) buffer[i] = i % 4 < 2 ? 0.14 : -0.14
  const saved = buffer.slice()
  const level = backingLevel([buffer, buffer, buffer])
  expect(level(0.4)).toBeLessThan(-36)
  expect(level(3)).toEqual(backingLevel([buffer])(3))
  expect(level(3)).toBeGreaterThan(-22)
  expect(level(9)).toBe(-96)
  expect(buffer).toEqual(saved)
})

function vowels(notes: Onset[], pitch: Float32Array, levels: Float32Array) {
  const detector = Float32Array.from({ length: Math.ceil(pitch.length * 0.625) * 2 + 2 }, (_, i) =>
    i % 2 ? 0.97 : pitch[Math.min(pitch.length - 1, Math.floor(i * 0.8))]!,
  )
  return settleVowels(notes, 120, new Float32Array(pitch.length * 80), levels, pitch, detector)
}

test('同音长句只有在换字和再次发声同时出现时才重弹，长音渐强与弱回声保持单键', () => {
  const notes = [{ start: 0.2, end: 1.5, midi: 60 }]
  const pitch = new Float32Array(180).fill(60)
  const levels = new Float32Array(180).fill(0.1).fill(0.05, 64, 70).fill(0.15, 70)
  expect(vowels(notes, pitch, levels)).toEqual(notes)
  vi.spyOn(vowel, 'vowelBoundary').mockImplementation((_, _midi, at) => ({
    at,
    change: at === 70 ? 0.55 : 0.05,
  }))
  expect(vowels(notes, pitch, levels)).toEqual([
    { start: 0.2, end: 0.7, midi: 60 },
    { start: 0.7, end: 1.5, midi: 60 },
  ])
  expect(vowels(notes, pitch, new Float32Array(180).fill(0.1))).toEqual(notes)
  expect(vowels(notes, pitch, levels.slice().fill(0.26, 20, 40))).toEqual(notes)
  expect(vowels(notes, pitch.slice().fill(64, 73), levels)).toEqual(notes)
})

test('前一字有独立的半音中心时修正同键误合并，连续唱稳的变化音保留', () => {
  const notes = [
    { start: 0.1, end: 0.42, midi: 60 },
    { start: 0.42, end: 0.7, midi: 60 },
  ]
  const levels = new Float32Array(100).fill(0.13)
  const pitch = new Float32Array(100).fill(60)
  expect(vowels(notes, pitch.slice().fill(59.04, 10, 42), levels).map((n) => n.midi)).toEqual([
    59, 60,
  ])
  expect(vowels(notes, pitch.slice().fill(59.72, 10, 42), levels)).toEqual(notes)
  expect(notes[0]?.midi).toBe(60)
})

test('两个字分别滑入同一主音时只按两次，清楚的四个半音起奏不合并', () => {
  vi.spyOn(harmony, 'tonalPrior').mockReturnValue((k) => (k === 61 ? 0 : 0.4))
  vi.spyOn(vowel, 'vowelBoundary').mockImplementation((_, _midi, at) => ({ at, change: 0.3 }))
  const notes = [
    { start: 0.2, end: 0.4, midi: 61 },
    { start: 0.4, end: 0.62, midi: 62 },
    { start: 0.62, end: 0.86, midi: 61 },
    { start: 0.86, end: 1.2, midi: 62 },
  ]
  const levels = new Float32Array(155).fill(0.12).fill(0.02, 60, 64)
  const pitch = new Float32Array(155).fill(62).fill(61, 20, 40).fill(61, 62, 86)
  expect(vowels(notes, pitch, levels)).toEqual(notes)
  const glide = pitch.slice().fill(61.44, 32, 40).fill(61.44, 74, 86)
  expect(vowels(notes, glide, levels)).toEqual([
    { start: 0.2, end: 0.62, midi: 62 },
    { start: 0.62, end: 1.2, midi: 62 },
  ])
  const articulated = levels.slice().fill(0.01, 38, 42).fill(0.01, 84, 88)
  expect(vowels(notes, glide, articulated)).toEqual(notes)
})

test('无换字的弱滑尾并回前一键，真实换字与休止不会被吞掉', () => {
  const notes = [
    { start: 0.1, end: 0.6, midi: 60 },
    { start: 0.6, end: 0.75, midi: 59 },
  ]
  const levels = Float32Array.from({ length: 100 }, (_, i) =>
    i <= 54 ? 0.12 : Math.max(0, 0.12 - (i - 54) * 0.0055),
  )
  const pitch = new Float32Array(100).fill(60).fill(59, 60)
  const boundary = vi.spyOn(vowel, 'vowelBoundary').mockReturnValue({ at: 60, change: 0.12 })
  expect(vowels(notes, pitch, levels)).toEqual([{ start: 0.1, end: 0.75, midi: 60 }])
  boundary.mockReturnValue({ at: 60, change: 0.48 })
  expect(vowels(notes, pitch, levels)).toEqual(notes)
  const rest = [notes[0]!, { ...notes[1]!, start: 0.69 }]
  expect(vowels(rest, pitch, levels)).toEqual(rest)
})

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

test('紧接主句的轻声应答保留远近，换气后另起的弱句不多扣力度', () => {
  const render = (gap: number, replies: number) => {
    const notes = Array.from({ length: 9 + replies }, (_, i) => {
      const start = i * 0.25 + (i < 9 ? 0 : gap)
      return { start, end: start + 0.25, midi: 60 + (i % 2), velocity: i < 9 ? 80 : 53 }
    })
    const levels = new Float32Array(500).fill(0.15).fill(0.045, 225)
    dynamics(notes, 120, 0, undefined, levels)
    return notes.slice(9).map((n) => n.velocity)
  }
  expect(Math.max(...render(0, 4))).toBeLessThan(42)
  expect(Math.min(...render(0.38, 4))).toBeGreaterThanOrEqual(42)
  expect(Math.min(...render(0, 2))).toBeGreaterThanOrEqual(42)
  expect(Math.min(...render(0, 10))).toBeGreaterThanOrEqual(42)
})

test('连续同键按原声的起音分轻重，保留每个字的按键与时间', () => {
  const notes = Array.from({ length: 7 }, (_, i) => ({
    start: i / 4,
    end: (i + 1) / 4,
    midi: 60,
    velocity: 70,
  }))
  const times = notes.map((n) => [n.start, n.end, n.midi])
  dynamics(
    notes,
    120,
    0,
    undefined,
    new Float32Array(175).fill(0.13).fill(0.16, 75, 93).fill(0.09, 100, 118),
  )
  expect(notes[3]!.velocity).toBeGreaterThan(notes[4]!.velocity + 10)
  expect(notes.map((n) => [n.start, n.end, n.midi])).toEqual(times)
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
    syncopation: { slot: 3, weight: [9, 1, 4, 2, 7, 1, 3, 9][i]!, touch: 3 },
  }))
  followPicking(bars, { offset: 1, lines })
  expect(bars.map((b) => b.strum[3])).toEqual([50, 50, -1, 50, 50, 50, -1, 50])
  expect(bars[2]!.strum[4]).toBe(53)
  expect(bars.every((b) => b.strum.filter((v) => v > 0).length === 3)).toBe(true)
})
