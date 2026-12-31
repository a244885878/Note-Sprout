import { expect, test } from 'vitest'
import { syllables } from '../../../src/transcribe/vocal/syllables'
import { sing } from '../../../src/transcribe/pipeline/vocalScore'
import { alignLinkedOnsets, clearEchoes } from '../../../src/transcribe/rhythm/rhythm'
import type { Onset } from '../../../src/transcribe/pitch/pitch'

function linked() {
  const notes = [
    { start: 0, end: 0.4, midi: 57 },
    { start: 0.4, end: 0.7, midi: 59 },
  ]
  const pcm = new Float32Array(8000)
  // 在交接点之后 60 ms 放置一段宽频脉冲。两模型分别给出起声和基频。
  for (let i = 3680; i < 4070; i += 17) pcm[i] = 0.8
  const levels = new Float32Array(100).fill(0.12)
  const detected = Float32Array.from({ length: 126 }, (_, i) => (i % 2 ? 0.9 : 57))
  const map = new Uint8Array(88 * 2 * 88)
  const index = map.length / 2 + 88 * Math.round((0.4 * 22050) / 256) + 59 - 21
  map[index + 5 * 88] = 195
  const align = () => alignLinkedOnsets(notes, map, pcm, detected, levels)
  return { notes, levels, detected, pcm, map, index, align }
}

test('起音峰和实际开口都靠后时连着移动交接点，保留原键和收尾', () => {
  const { notes, align } = linked()
  align()
  expect(notes).toEqual([
    { start: 0, end: 0.43, midi: 57 },
    { start: 0.43, end: 0.7, midi: 59 },
  ])
  const repeated = linked()
  repeated.notes[0]!.midi = 59
  repeated.notes[0]!.end = 0.38
  repeated.detected.fill(0)
  repeated.align()
  expect(repeated.notes.map((n) => [n.start, n.end])).toEqual([
    [0, 0.38],
    [0.43, 0.7],
  ])
})

test('缺少原声或起音证据、已唱稳、短音、换气和跳进均保留原时刻', () => {
  const cases: ((input: ReturnType<typeof linked>) => void)[] = [
    ({ pcm }) => pcm.fill(0),
    ({ map }) => map.fill(0),
    ({ map, index }) => {
      map[index] = 250
    },
    ({ levels }) => levels.fill(0.001),
    ({ detected }) => {
      detected[50] = 59
    },
    ({ notes }) => {
      notes[1]!.end = 0.52
    },
    ({ notes }) => {
      notes[0]!.end = 0.32
    },
    ({ notes }) => {
      notes[0]!.midi = 47
    },
  ]
  for (const change of cases) {
    const input = linked()
    change(input)
    const before = input.notes.map((n) => ({ ...n }))
    input.align()
    expect(input.notes).toEqual(before)
  }
})

function evaluate(
  notes: Onset[],
  pitch: Float32Array,
  confidence: number,
  levels = new Float32Array(pitch.length).fill(0.12),
  model = pitch,
) {
  const detected = Float32Array.from({ length: Math.ceil(pitch.length / 1.6) * 2 }, (_, i) =>
    i % 2 ? confidence : model[Math.floor(i * 0.8)]!,
  )
  const pcm = Float32Array.from(
    { length: pitch.length * 80 },
    (_, i) => levels[Math.floor(i / 80)]! * Math.sin((2 * Math.PI * 220 * i) / 8000),
  )
  return syllables(notes, pitch, levels, detected, 120, pcm)
}

test('低置信度的滑入短音归到元音，清晰的快速跳进仍有独立琴键', () => {
  const notes = () => [
    { start: 0, end: 0.3, midi: 57 },
    { start: 0.3, end: 0.37, midi: 55 },
    { start: 0.37, end: 0.6, midi: 59 },
  ]
  const pitch = new Float32Array(60).fill(57).fill(55, 30, 37).fill(59, 37)
  expect(evaluate(notes(), pitch, 0.45).map((n) => n.midi)).toEqual([57, 59])
  expect(evaluate(notes(), pitch, 0.9)).toEqual(notes())
})

test('清辅音后的短元音也能独立落键，滑尾和单纯的音量起伏仍连在原键上', () => {
  const notes = () => [
    { start: 0, end: 0.24, midi: 57 },
    { start: 0.24, end: 0.32, midi: 55 },
    { start: 0.56, end: 0.96, midi: 57 },
  ]
  const pitch = new Float32Array(96).fill(57).fill(55, 24, 27).fill(55.5, 27, 29).fill(0, 29, 56)
  const levels = new Float32Array(96).fill(0.12).fill(0.04, 23, 26).fill(0, 32, 56)
  expect(evaluate(notes(), pitch, 0.9, levels)).toEqual(notes())
  expect(evaluate(notes(), pitch, 0.9).map((n) => n.midi)).toEqual([57, 57])
  const ripple = new Float32Array(96).fill(0.12).fill(0.03, 24, 25)
  expect(evaluate(notes(), pitch, 0.9, ripple).map((n) => n.midi)).toEqual([57, 57])
  expect(evaluate(notes(), pitch, 0.4, levels).map((n) => n.midi)).toEqual([57, 57])
  const tail = levels.slice().fill(0.03, 26, 32)
  expect(evaluate(notes(), pitch, 0.9, tail).map((n) => n.midi)).toEqual([57, 57])
})

test('差分人声的高泛音需要模型支持，独立的高音保留', () => {
  const notes = () => [
    { start: 0, end: 0.5, midi: 57 },
    { start: 0.5, end: 0.72, midi: 85 },
    { start: 1, end: 1.4, midi: 59 },
  ]
  const pitch = new Float32Array(140).fill(57).fill(85, 50, 72).fill(59, 100)
  const low = pitch.slice().fill(57, 50, 72)
  expect(evaluate(notes(), pitch, 0.5, undefined, low)).toEqual([
    { start: 0, end: 0.72, midi: 57 },
    notes()[2],
  ])
  expect(evaluate(notes(), pitch, 0.9)).toEqual(notes())
})

test('短辅音仍能连到下一键，真实静音和换气不补音', () => {
  const notes = () => [
    { start: 0, end: 0.1, midi: 57 },
    { start: 0.25, end: 0.6, midi: 59 },
    { start: 0.9, end: 1.2, midi: 59 },
  ]
  const pitch = new Float32Array(120).fill(57).fill(59, 25)
  const levels = new Float32Array(120).fill(0.12).fill(0.02, 10, 25)
  expect(evaluate(notes(), pitch, 0.9, levels).map((n) => n.end)).toEqual([0.21, 0.6, 1.2])
  expect(evaluate(notes(), pitch, 0.9, levels.fill(0, 10, 25))).toEqual(notes())
})

test('相同拍点上重复咬字需要能量或音色证据，持续元音不跟节拍重复敲击', () => {
  const notes = () => [
    ...Array.from({ length: 12 }, (_, i) => ({ start: i / 4, end: (i + 1) / 4, midi: 57 })),
    { start: 3, end: 4, midi: 57 },
  ]
  const pitch = new Float32Array(400).fill(57)
  expect(evaluate(notes(), pitch, 0.55)).toEqual(notes())
  const levels = new Float32Array(400).fill(0.12).fill(0.02, 349, 352)
  const result = evaluate(notes(), pitch, 0.55, levels)
  expect(result).toHaveLength(14)
  expect(result.at(-1)?.start).toBeCloseTo(3.5, 1)
})

test('全曲节奏证据处于临界时，远处一个起音的差异不会把末尾的持续元音拆开', () => {
  // 同一段录音，开头一个字被识别在正拍或反拍。合成相位集中度分别
  // 略高于、略低于旧阈值 0.29。末尾元音只短暂变弱，没有重新开口。
  function last(early: boolean) {
    const notes = Array.from({ length: 100 }, (_, i) => {
      const off = i % 3 === 0 || i === 1 || (early && i === 2)
      const start = i * 0.5 + (off ? 0.125 : 0)
      return { start, end: start + 0.18, midi: 57 }
    })
    notes.push({ start: 50, end: 51, midi: 57 })
    const pitch = new Float32Array(5100).fill(57)
    const levels = new Float32Array(5100).fill(0.12).fill(0.068, 5049, 5052)
    return evaluate(notes, pitch, 0.55, levels).filter((n) => n.start >= 50)
  }
  const held = [{ start: 50, end: 51, midi: 57 }]
  expect(last(true)).toEqual(held)
  expect(last(false)).toEqual(held)
})

function softPulse(shift: boolean, offbeats = 14) {
  const samples = new Float32Array(21 * 8000)
  for (let i = 0; i < 40; i++) {
    const off = Math.floor(((i + 1) * offbeats) / 40) !== Math.floor((i * offbeats) / 40)
    const first = i * 4000 + (off && !(shift && i === 2) ? 1000 : 0)
    for (let j = first; j < first + 1440; j++)
      samples[j] = 0.16 * Math.sin((2 * Math.PI * 220 * j) / 8000)
  }
  return samples
}

test.each([0.49, 0.93])('模型置信度 %f 时，远处起音变化不影响末尾换元音的重击', (confidence) => {
  function last(shift: boolean) {
    const samples = softPulse(shift)
    for (let i = 20 * 8000; i < samples.length; i++) {
      const p = (2 * Math.PI * 220 * i) / 8000
      const harmonic = i < 20.5 * 8000 ? 2 : 5
      const level = i >= 20.49 * 8000 && i < 20.52 * 8000 ? 0.58 : 1
      samples[i] = level * 0.16 * (Math.sin(p) + 0.85 * Math.sin(harmonic * p))
    }
    const detected = Float32Array.from({ length: 21 * 125 }, (_, i) =>
      i % 2 === 0 ? 57 : Math.abs(i * 0.008 - 20.5) < 0.028 ? confidence : 0.93,
    )
    return sing(samples, detected, 120).phrasing.filter(([start]) => start >= 19950)
  }
  for (const moved of [false, true]) {
    const tail = last(moved)
    expect(tail.map((n) => n[2])).toEqual([57, 57])
    expect(Math.abs(tail[1]![0] - 20500)).toBeLessThanOrEqual(40)
  }
})

test.each([
  [57, 0],
  [64, 0.02],
  [60, 0.02],
] as const)('弱拍里明确跳进再落到 %i，保留中央唱稳的短音', (goal, shift) => {
  const samples = softPulse(false)
  const key = (t: number) => (t < 20.52 + shift ? 57 : t < 20.61 + shift ? 62 : goal)
  for (let i = 20 * 8000; i < samples.length; i++) {
    const midi = key(i / 8000)
    const hz = 220 * 2 ** ((midi - 57) / 12)
    samples[i] = (midi === 62 ? 0.24 : 0.16) * Math.sin((2 * Math.PI * hz * i) / 8000)
  }
  const detected = Float32Array.from({ length: 21 * 125 }, (_, i) => {
    const t = (i >> 1) * 0.016
    if (i % 2 === 0) return key(t)
    return t < 20.508 + shift || t > 20.622 + shift || Math.abs(t - 20.57 - shift) < 0.025
      ? 0.93
      : 0.45
  })
  expect(
    sing(samples, detected, 120)
      .phrasing.slice(-3)
      .map((n) => n[2]),
  ).toEqual([57, 62, goal])
})

test('元音末尾不足一个分析窗，截断或补静音得到同样的持键', () => {
  const audio = softPulse(false, 13)
  for (let i = 20 * 8000; i < 20.6 * 8000; i++) {
    const p = (2 * Math.PI * 220 * i) / 8000
    const level = i >= 20.49 * 8000 && i < 20.52 * 8000 ? 0.4 : 1
    audio[i] = level * 0.16 * (Math.sin(p) + 0.85 * Math.sin(2 * p))
  }
  const detected = Float32Array.from({ length: 21 * 125 }, (_, i) =>
    i % 2 === 0 ? 57 : Math.abs(i * 0.008 - 20.5) < 0.028 ? 0.55 : 0.93,
  )
  const tail = (stop: number) =>
    sing(audio.slice(0, stop * 8000), detected, 120).phrasing.filter(([start]) => start > 19950)
  expect(tail(20.9)).toHaveLength(1)
  expect(tail(20.6)).toEqual(tail(20.9))
})

test('真静音之后重新发声的弱字保留，不能按残响处理', () => {
  const samples = Float32Array.from({ length: 8000 }, (_, i) => {
    const level = i < 4000 ? 0.25 : i < 4080 ? 0.06 : i < 4240 ? 0 : i < 5520 ? 0.028 : 0
    return level * Math.sin((2 * Math.PI * 220 * i) / 8000)
  })
  const detected = Float32Array.from({ length: 126 }, (_, i) =>
    i % 2 === 0 ? 57 : i * 0.008 < 0.5 ? 0.92 : 0.69,
  )
  const line = sing(samples, detected, 120).phrasing
  expect(line.map(([start, end, key]) => [start, end, key])).toEqual([
    [0, 510, 57],
    [530, 690, 57],
  ])
})

test('同音换元音有独立字头，单纯改变音量和轻微颤音不重新落键', () => {
  const notes = () => [
    ...Array.from({ length: 12 }, (_, i) => ({ start: i / 4, end: (i + 1) / 4, midi: 57 })),
    { start: 3, end: 4, midi: 57 },
  ]
  const levels = new Float32Array(400).fill(0.12)
  const pitch = new Float32Array(400).fill(57)
  const model = Float32Array.from({ length: 500 }, (_, i) => (i % 2 ? 0.95 : 57))
  const wave = (change: boolean) =>
    Float32Array.from({ length: 32000 }, (_, i) => {
      const phase = (2 * Math.PI * 220 * i) / 8000 + Math.sin((2 * Math.PI * 5 * i) / 8000)
      const extra = change && i >= 28000 ? 5 : 2
      return (Math.sin(phase) + 1.6 * Math.sin(phase * extra)) * (i < 28000 ? 0.12 : 0.08)
    })
  expect(syllables(notes(), pitch, levels, model, 120, wave(false))).toEqual(notes())
  const result = syllables(notes(), pitch, levels, model, 120, wave(true))
  expect(result).toHaveLength(14)
  expect(result.at(-1)?.start).toBeCloseTo(3.5, 1)
})

test('混响下的短弱起有独立的基音才提前起奏，连到下一键的滑入仍合并', () => {
  const notes = () => [
    { start: 0, end: 0.52, midi: 64 },
    { start: 0.6, end: 0.66, midi: 57 },
    { start: 0.66, end: 0.98, midi: 60 },
  ]
  const pitch = new Float32Array(98).fill(64).fill(0, 52, 60).fill(57, 60, 66).fill(60, 66)
  const levels = new Float32Array(98).fill(0.02).fill(0.14, 48)
  const result = evaluate(notes(), pitch, 0.63, levels)
  expect(result[0]!.end).toBe(0.48)
  expect(result[1]).toEqual({ start: 0.48, end: 0.66, midi: 57 })
  expect(evaluate(notes(), pitch, 0.63).map((n) => n.midi)).toEqual([64, 60])
})

test('低置信的残响不重击，保留低音量的清楚短音，尾音中重新发声按实际时间起奏', () => {
  const notes = () => [
    { start: 0, end: 0.5, midi: 57 },
    { start: 0.5, end: 0.7, midi: 57 },
  ]
  const levels = new Float32Array(90).fill(0.14).fill(0.02, 50)
  const low = new Float32Array(114)
  expect(clearEchoes(notes(), levels, low)).toEqual(notes().slice(0, 1))
  const clear = Float32Array.from(low, (_, i) => (i % 2 ? 0.86 : 57))
  expect(clearEchoes(notes(), levels, clear)).toEqual(notes())
  const delayed = notes()
  delayed[1]!.end = 0.9
  expect(clearEchoes(delayed, levels.fill(0.12, 66), low)[1]!.start).toBe(0.66)
})

test('气口中的弱同音要在强起音之前且没有清楚基频才当作回声', () => {
  const prior = { start: 0.1, end: 0.45, midi: 60 }
  const weak = { start: 0.64, end: 0.77, midi: 60 }
  const next = { start: 0.77, end: 0.99, midi: 62 }
  const line = [prior, weak, next]
  const levels = new Float32Array(110).fill(0.18).fill(0.022, 45, 76)
  const low = new Float32Array(144)
  const clear = Float32Array.from(low, (_, i) => (i % 2 ? 0.9 : 60))
  expect(clearEchoes(line, levels, low)).toEqual([prior, next])
  expect(clearEchoes(line, levels, clear)).toEqual(line)
  expect(clearEchoes(line, levels.subarray(0, 77), low)).toEqual(line)
  expect(clearEchoes([prior, weak], levels, low)).toEqual([prior, weak])
  expect(clearEchoes([prior, weak, { ...next, start: 0.84 }], levels, low)).toContain(weak)
  expect(clearEchoes([{ ...prior, midi: 61 }, weak, next], levels, low)).toContain(weak)
  expect(clearEchoes(line, levels.slice().fill(0.065, 76), low)).toContain(weak)
  expect(clearEchoes(line, levels.slice().fill(0.05, 64, 76), low)).toContain(weak)
})

test('同一个字收尾时滑低不额外敲键，停稳的低音和独立强调的跳进仍保留', () => {
  const notes = () => [
    { start: 0, end: 0.4, midi: 60 },
    { start: 0.4, end: 0.54, midi: 55 },
    { start: 1, end: 1.2, midi: 60 },
  ]
  const pitch = new Float32Array(120).fill(60).fill(0, 54, 100)
  for (let i = 31; i < 54; i++) pitch[i] = 60 - (i - 30) * 0.31
  const levels = new Float32Array(120).fill(0.14).fill(0.06, 40, 54)
  expect(evaluate(notes(), pitch, 0.85, levels)).toEqual([
    { start: 0, end: 0.54, midi: 60 },
    notes()[2],
  ])
  expect(evaluate(notes(), pitch.slice().fill(55, 40, 54), 0.85, levels)).toEqual(notes())
  expect(evaluate(notes(), pitch, 0.85, levels.slice().fill(0.15, 40, 54))).toEqual(notes())
})

test('换气孤立的微弱噪音不抢先发声，稳定或有重音的单音保留', () => {
  const notes = () => [
    { start: 0, end: 0.4, midi: 59 },
    { start: 0.7, end: 0.75, midi: 62 },
    { start: 0.9, end: 1.2, midi: 56 },
  ]
  const pitch = new Float32Array(120).fill(59, 0, 40).fill(62, 70, 75).fill(56, 90)
  const levels = new Float32Array(120).fill(0.14).fill(0, 40, 90).fill(0.04, 70, 75)
  expect(evaluate(notes(), pitch, 0.6, levels).map((n) => n.midi)).toEqual([59, 56])
  expect(evaluate(notes(), pitch, 0.94, levels)).toEqual(notes())
  expect(evaluate(notes(), pitch, 0.62, levels.slice().fill(0.14, 70, 75))).toEqual(notes())
})
