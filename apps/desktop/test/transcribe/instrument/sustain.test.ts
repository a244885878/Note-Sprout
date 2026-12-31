import { expect, test } from 'vitest'
import { frequency } from '@notesprout/music-theory'
import { arrange } from '../../../src/library/score/arrangement'
import { transpose } from '../../../src/piano/demo/fingering'
import { pack, unpack } from '../../../../../tools/converter/src/score'
import { introLine } from '../../../src/transcribe/instrument/intro'
import { phraseEndings, pickingPattern } from '../../../src/transcribe/instrument/picking'
import { analysisRate, type Onset } from '../../../src/transcribe/pitch/pitch'
import { sustain } from '../../../src/transcribe/instrument/sustain'
import { upperVoice } from '../../../src/transcribe/layers/unison'
import { upperLine } from '../../../src/transcribe/layers/upperLine'

const sine = (midi: number, i: number) =>
  Math.sin((2 * Math.PI * frequency(midi) * i) / analysisRate)
const note = (midi: number, start: number, end: number) => ({ midi, start, end })

// 模拟独立的音高模型、跟踪后的逐帧基频和分轨音频，三者不一定同声部。
function sample(key: (t: number) => number, signal?: (i: number) => number, seconds = 2) {
  const pcm = Float32Array.from({ length: analysisRate * seconds }, (_, i) =>
    signal ? signal(i) : 0.16 * sine(key(i / analysisRate), i),
  )
  const levels = new Float32Array(seconds * 100).fill(0.1)
  const pitch = Float32Array.from({ length: seconds * 100 }, (_, i) => key(i * 0.01 + 0.005))
  const detected = Float32Array.from({ length: seconds * 125 }, (_, i) =>
    i % 2 ? 0.94 : key(i * 0.008),
  )
  return {
    levels,
    pitch,
    detected,
    play: (...notes: Onset[]) => sustain(notes, 120, pcm, levels, pitch, detected),
  }
}

test('收声后贴着上一字的微弱同音残响不再击键，清楚或重新变响的弱音照弹', () => {
  const line = () => [note(57, 0.1, 0.5), note(57, 0.54, 0.69)]
  const { levels, detected, play } = sample(() => 57)
  levels.fill(0.04, 50, 54).fill(0.01, 54)
  expect(play(...line())).toHaveLength(2)
  for (let i = 1; i < detected.length; i += 2) detected[i] = 0.52
  expect(play(...line())).toEqual([line()[0]])
  levels.fill(0.02, 60, 69)
  expect(play(...line())).toHaveLength(2)
})

test('持续主音上方的和声不触发换键，真正唱出的三度回转要保留', () => {
  const key = (t: number) => (t >= 0.5 && t < 0.75 ? 64 : 60)
  const turn = () => [note(60, 0.1, 0.5), note(64, 0.5, 0.75), note(60, 0.75, 1.2)]
  const duet = sample(key, (i) => 0.2 * sine(60, i) + 0.06 * sine(64, i))
  expect(duet.play(...turn())).toEqual([note(60, 0.1, 1.2)])
  expect(duet.pitch[64]).toBe(60)
  expect(sample(key).play(...turn())).toEqual(turn())
})

test('同音延续只弹一次，换气、重新开口以及不同元音各自保留起音', () => {
  const repeated = () => [note(60, 0.1, 0.5), note(60, 0.5, 1)]
  const constant = sample(() => 60)
  expect(constant.play(...repeated())).toEqual([note(60, 0.1, 1)])
  expect(constant.play(note(60, 0.1, 0.4), note(60, 0.5, 1))).toHaveLength(2)
  constant.levels.fill(0.01, 47, 53)
  expect(constant.play(...repeated())).toEqual(repeated())
  const changed = sample(
    () => 60,
    (i) => 0.07 * sine(60, i) + 0.2 * sine(i < 4000 ? 72 : 84, i),
  )
  expect(changed.play(...repeated())).toEqual(repeated())
})

test('换气后不把滑入的擦音另弹成一个低音，唱稳的短弱起不删', () => {
  const pickup = () => [note(57, 0.2, 0.34), note(60, 0.34, 0.8)]
  const slide = sample((t) => (t < 0.34 ? 53 + (7 * (t - 0.2)) / 0.14 : 60))
  slide.levels.fill(0.012, 20, 25)
  expect(slide.play(...pickup())).toEqual([note(60, 0.25, 0.8)])
  const clear = sample((t) => (t < 0.34 ? 57 : 60))
  clear.levels.fill(0.012, 20, 25)
  expect(clear.play(...pickup())).toEqual(pickup())
})

test('隔着低置信度的短暂低八度时延续原音，独立低音不动', () => {
  const leap = () => [note(62, 0.1, 0.45), note(50, 0.45, 0.63), note(64, 0.63, 1)]
  const s = sample((t) => (t < 0.45 ? 62 : t < 0.63 ? 50 : 64))
  expect(s.play(...leap())).toEqual(leap())
  for (let i = 28; i < 40; i++) s.detected[2 * i + 1] = 0.2
  expect(s.play(...leap())).toEqual([note(62, 0.1, 0.63), note(64, 0.63, 1)])
})

test('弱尾音紧贴原键后向上跳进时不多按低音，有独立音高的低音照弹', () => {
  const phrase = () => [note(53, 0.1, 0.5), note(51, 0.5, 0.68), note(62, 0.68, 1.2)]
  const line = sample((t) => (t < 0.5 ? 53 : t < 0.68 ? 51 : 62))
  line.levels.fill(0.07, 50, 68)
  expect(line.play(...phrase())).toEqual(phrase())
  for (let i = 31; i < 43; i++) line.detected[2 * i + 1] = 0.38
  expect(line.play(...phrase())).toEqual([note(53, 0.1, 0.68), note(62, 0.68, 1.2)])
  line.levels.fill(0.12, 50, 68)
  expect(line.play(...phrase())).toEqual(phrase())
})

test('即使音高很明确，持续衰减的隔音回声也不重弹，轻声重唱要留', () => {
  const phrase = () => [
    note(67, 0.1, 0.4),
    note(65, 0.4, 0.6),
    note(67, 0.6, 0.78),
    note(62, 0.78, 1.1),
  ]
  const line = sample((t) => (t < 0.4 ? 67 : t < 0.6 ? 65 : t < 0.78 ? 67 : 62))
  line.levels.fill(0.016, 60, 78)
  line.levels.set([0.04, 0.028, 0.022], 60)
  expect(line.play(...phrase()).map((n) => n.midi)).toEqual([67, 65, 62])
  line.levels.set([0.009, 0.01, 0.014], 60)
  expect(line.play(...phrase())).toEqual(phrase())
})

test('主唱收尾时和声浮现，下一字另有音高也不跟着和声换键', () => {
  const phrase = () => [note(53, 0.1, 0.5), note(58, 0.5, 0.61), note(55, 0.61, 1.2)]
  const key = (t: number) => (t < 0.5 ? 53 : t < 0.61 ? 58 : 55)
  const duet = sample(key, (i) => 0.16 * sine(53, i) + 0.05 * sine(58, i))
  const solo = sample(key)
  for (const line of [duet, solo]) line.levels.fill(0.045, 57, 61)
  expect(duet.play(...phrase())).toEqual([note(53, 0.1, 0.61), note(55, 0.61, 1.2)])
  expect(solo.play(...phrase())).toEqual(phrase())
})

test('元音稳定换高时只微调相邻边界，音高模型不一致时不挪拍', () => {
  const phrase = () => [note(60, 0.1, 0.51), note(62, 0.51, 1.04)]
  const s = sample((t) => (t < 0.56 ? 60 : 62))
  const adjusted = s.play(...phrase())
  expect(adjusted[0]!.end).toBe(adjusted[1]!.start)
  expect(Math.abs(adjusted[1]!.start - 0.56)).toBeLessThan(0.011)
  for (let i = 30; i < 35; i++) s.detected[2 * i] = 62
  expect(s.play(...phrase())).toEqual(phrase())
})

test('分解和弦的独立高音按原八度落键，保留开头、空小节和真正再次触键', () => {
  const original = [
    0,
    0,
    81,
    83,
    0,
    88,
    0,
    0,
    ...new Array<number>(8).fill(0),
    86,
    0,
    86,
    0,
    83,
    0,
    0,
    0,
  ]
  const pcm = Float32Array.from({ length: original.length * 1600 }, (_, i) => {
    const k = original[Math.floor(i / 1600)]!
    return k ? 0.12 * sine(k, i) + 0.04 * sine(53, i) : 0
  })
  const bars = introLine(pcm, [], 0.2, 3, () => 0)
  expect(bars.flatMap((b) => b.pattern)).toEqual(original)
  expect(bars[1]!.strum).toEqual(Array(8).fill(0))
  const sheet = {
    title: '测试',
    author: '测试',
    bpm: 150,
    sections: [
      {
        name: '前奏',
        bars: bars.map((b) => ({
          ...b,
          pitches: [60, ...Array(7).fill(null)],
          strengths: [67],
          symbol: 'C',
        })),
      },
    ],
  }
  const manual = arrange({
    ...sheet,
    sections: sheet.sections.map((section) => ({
      ...section,
      bars: section.bars.map((b) => ({ ...b, carry: undefined })),
    })),
  })
  const generated = arrange({ ...sheet, vocalAnalysis: 'test' })
  expect(generated.solo).not.toHaveProperty('pianoPedal')
  expect(manual.vocal.pianoPedal).toBeUndefined()
  expect(generated.vocal.notes.map((n) => n.start)).toEqual(manual.vocal.notes.map((n) => n.start))
  expect(generated.vocal.pianoPedal?.some((n) => n > 0.5)).toBe(true)
  expect(transpose(generated.vocal, -1).pianoPedal).toEqual(generated.vocal.pianoPedal)
  const exported = arrange(pack(unpack(generated)))
  expect(exported.vocal.pianoPedal).toEqual(generated.vocal.pianoPedal)
})

test('低音的八度泛音不能触发高音旋律分支', () => {
  expect(
    upperLine(8, (i) => {
      const f = new Float64Array(107)
      const key = 64 + (i % 3)
      f[key] = 1
      f[key + 12] = 0.72
      f[key + 19] = 0.48
      return f
    }),
  ).toBeUndefined()
})

test('间奏开头排除上小节的余振，同时起奏的新音保留', () => {
  const before = new Float64Array(107)
  before[81] = 0.85
  const phrase = upperLine(
    8,
    (i) => {
      const frame = new Float64Array(107)
      if (!i) {
        frame[81] = 0.8
        frame[65] = 0.52
      }
      if (i % 2) frame[76 + i] = 1
      return frame
    },
    before,
  )
  expect(phrase![0]!.pattern[0]).toBe(65)
})

test('自动前奏的快速相邻键及时抬踏板，不改变谱上的落键', () => {
  const bar = {
    symbol: 'C',
    pitches: [60, ...Array(7).fill(null)],
    strengths: [60],
    pattern: [60, 64, 65, 67, 0, 0, 0, 0],
    strum: [55, 48, 58, 62, -1, -1, 0, 0],
    carry: 0,
  }
  const { vocal } = arrange({
    title: '踏板',
    author: '测试',
    bpm: 150,
    vocalAnalysis: 'test',
    sections: [{ name: '前奏', bars: [bar] }],
  })
  expect(vocal.notes.filter((n) => !n.rest).map((n) => n.start)).toEqual([0, 1, 2, 3])
  expect(vocal.pianoPedal![0]).toBeLessThan(vocal.eighth)
  expect(vocal.pianoPedal![1]).toBeLessThan(vocal.pianoPedal![0]!)
  expect(vocal.pianoPedal![1]).toBeLessThan(0.03)
  expect(vocal.pianoPedal![1]).toBeLessThan(vocal.pianoPedal![2]!)
})

test('密集和声中的渐强高音只起一次，短暂变弱不重弹', () => {
  const phrase = upperLine(24, (i) => {
    const f = new Float64Array(107)
    if (i < 8) {
      if (i % 2 === 0) f[80 + i] = 1
    } else {
      for (const k of [48, 51, 54, 57, 60]) f[k] = 0.28
      f[82] = i < 10 ? 0.11 : i === 14 ? 0.16 : 0.78
    }
    return f
  })
  const keys = phrase!.flatMap((b) => b.pattern)
  expect(keys.slice(8).filter(Boolean)).toEqual([82])
  expect(keys[10]).toBe(82)
})

test('独奏转入合奏后不会在每次泛音衰减时掉八度，真正的高声部保留', () => {
  const trace = (treble: boolean) =>
    upperLine(32, (i) => {
      const f = new Float64Array(107)
      if (i < 8) {
        if (i % 2 === 0) f[80 + i] = 1
        return f
      }
      for (const k of [48, 51, 54, 57, 60]) f[k] = 0.4
      const center = [70, 72, 70, 69][Math.floor((i - 8) / 6)]!
      const phase = (i - 8) % 6
      f[center] = phase ? 0.85 : 1
      f[center + 12] = treble ? 1.4 : phase < 3 ? 0.52 : 0
      if (!phase) f[58] = 1.4
      return f
    })!
      .flatMap((bar) => bar.pattern)
      .slice(8)
      .flatMap((m, i) => (m ? [[i, m]] : []))
  expect(trace(false)).toEqual([
    [0, 70],
    [6, 72],
    [12, 70],
    [18, 69],
  ])
  expect(trace(true)).toEqual([
    [0, 82],
    [6, 84],
    [12, 82],
    [18, 81],
  ])
})

test('合奏过渡到稀疏尾奏时，只保留有独立起音并持续的收束音', () => {
  function ending(onset: number, mean: number) {
    const phrase = upperLine(
      32,
      (i) => {
        const f = new Float64Array(107)
        if (i < 8) {
          if (i % 2 === 0) f[80 + i] = 1
          return f
        }
        if (i < 25) for (const k of [48, 51, 54, 57, 60]) f[k] = 0.4
        if (i < 29) f[70] = 0.68
        if (i >= 25 && i < 29) f[62] = i === 25 ? 0.74 : 0.46
        return f
      },
      undefined,
      (i, midi) => (i === 25 && midi === 62 ? { mean, onset, peak: 0.83, floor: 0.2 } : undefined),
    )
    return phrase!
      .flatMap((b) => b.pattern)
      .slice(8)
      .filter(Boolean)
  }
  expect(ending(0.86, 0.65)).toEqual([70, 62])
  expect(ending(0.36, 0.65)).toEqual([70])
  expect(ending(0.86, 0.14)).toEqual([70])
})

test('小节末的高音按实际余振跨线，下一小节不重复起音', () => {
  const phrase = upperLine(16, (i) => {
    const f = new Float64Array(107)
    if (i === 1 || i === 3) f[76 + i] = 1
    if (i >= 7 && i < 12) f[85] = 1
    if (i === 14) f[80] = 1
    return f
  })!
  expect(phrase[0]?.carry).toBe(4)
  expect(phrase[1]?.strum.slice(0, 6)).toEqual([0, 0, 0, 0, 0, 0])
  const bars = phrase.map((b) => ({
    ...b,
    pitches: [60, ...Array(7).fill(null)],
    strengths: [60],
    symbol: 'C',
  }))
  const sheet = {
    title: '延音',
    author: '测试',
    bpm: 150,
    vocalAnalysis: 'test',
    sections: [{ name: '前奏', bars }],
  }
  const { vocal } = arrange(sheet)
  const n = vocal.notes.find((n) => n.key.midi === 85)!
  expect(vocal.pianoPedal?.[n.index]).toBeCloseTo(4 * vocal.eighth + 0.63)
  bars[0]!.carry = 9
  expect(() => arrange(sheet)).toThrow('弹唱延音')
})

test('一条连续滑音经过中间键时只弹两端，唱稳的经过音照弹', () => {
  const line = () => [note(60, 0.15, 0.5), note(62, 0.5, 0.6), note(64, 0.6, 0.98)]
  const slide = sample((t) => Math.min(64, Math.max(60, 60 + 25 * (t - 0.47))))
  expect(slide.play(...line())).toEqual([note(60, 0.15, 0.55), note(64, 0.55, 0.98)])
  const steps = sample((t) => (t < 0.5 ? 60 : t < 0.6 ? 62 : 64))
  expect(steps.play(...line())).toEqual(line())
})

test('夹在两个字之间的低置信度气声留空，弱唱但有稳定音高时照弹', () => {
  const line = () => [note(64, 0.1, 0.5), note(66, 0.5, 0.64), note(64, 0.64, 1)]
  const weak = sample((t) => (t < 0.5 || t >= 0.64 ? 64 : 66))
  weak.levels.fill(0.026, 50, 64)
  expect(weak.play(...line())).toEqual(line())
  for (let i = 31; i <= 40; i++) weak.detected[2 * i + 1] = 0.15
  expect(weak.play(...line())).toEqual([note(64, 0.1, 0.5), note(64, 0.64, 1)])
})

test('叠唱中上方主音有独立基音和倍频才修正短暂的低声部', () => {
  const layered = Float32Array.from(
    { length: 8000 },
    (_, i) => 0.055 * sine(55, i) + 0.16 * sine(58, i) + 0.11 * sine(70, i),
  )
  expect(upperVoice(layered, 30, 45, 55, 59)).toBe(58)
  const without = Float32Array.from(
    { length: 8000 },
    (_, i) => 0.16 * sine(55, i) + 0.08 * sine(67, i),
  )
  expect(upperVoice(without, 30, 45, 55, 59)).toBe(55)
})

test('短暂但独立唱稳的变化音不因整首大调背景被合并', () => {
  const keys = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64]
  const context = keys.map((k, i) => note(k, i * 0.5, (i + 1) * 0.5))
  const track = sample(
    (t) => (t < 5 ? keys[Math.floor(2 * t)]! : t >= 5.2 && t < 5.33 ? 61 : 62),
    undefined,
    6,
  )
  const stable = track.play(...context, note(62, 5, 5.2), note(61, 5.2, 5.33), note(62, 5.33, 5.8))
  expect(stable.some((n) => n.midi === 61)).toBe(true)
})

test('调外字头连贯滑入调内时只弹落点，有独立换气时不并音', () => {
  const keys = [60, 62, 64, 65, 67, 69, 71, 72, 67, 64]
  const context = () => keys.map((k, i) => note(k, i * 0.5, (i + 1) * 0.5))
  const key = (t: number) =>
    t < 5 ? keys[Math.floor(2 * t)]! : Math.min(62, Math.max(60.3, 61.5 + (t - 5.25) * 13))
  const slide = sample(key, (i) => 0.12 * sine(62, i), 6)
  const run = () => slide.play(...context(), note(61, 5.1, 5.25), note(62, 5.25, 5.45))
  expect(run().slice(keys.length)).toEqual([note(62, 5.1, 5.45)])
  slide.levels.fill(0.006, 523, 528)
  expect(
    run()
      .slice(keys.length)
      .map((n) => n.midi),
  ).toEqual([61, 62])
})

test('稳定的短低音和句尾换音不会被当成混声或滑音吞掉', () => {
  const jump = [note(62, 0.1, 0.45), note(50, 0.45, 0.51), note(64, 0.51, 1)]
  const low = sample((t) => (t < 0.45 ? 62 : t < 0.51 ? 50 : 64))
  expect(low.play(...jump).map((n) => n.midi)).toEqual([62, 50, 64])
  const tail = sample((t) => (t < 0.75 ? 64 : 62))
  expect(tail.play(note(64, 0.1, 0.75), note(62, 0.75, 0.89))).toHaveLength(2)
})

test('低音只在字头短暂下探并渐强滑进下一字，给真正的元音留一次触键', () => {
  const line = () => [note(62, 0.1, 0.5), note(52, 0.5, 0.62), note(59, 0.62, 1.2)]
  const slide = sample((t) => (t < 0.5 ? 62 : t < 0.62 ? 51 + 18 * (t - 0.5) : 59))
  slide.levels.fill(0.026, 50, 56)
  for (let i = 31; i <= 38; i++) slide.detected[2 * i + 1] = 0.45
  expect(slide.play(...line())).toEqual([note(62, 0.1, 0.5), note(59, 0.62, 1.2)])
  const low = sample((t) => (t < 0.5 ? 62 : t < 0.62 ? 52 : 59))
  low.levels.fill(0.026, 50, 56)
  expect(low.play(...line())).toEqual(line())
})

test('轻声分解和弦按前后半小节反复出现的弱起对齐，单次波动不挪拍', () => {
  const count = 12
  const bass = new Float32Array(16000 * count)
  const harmony = (once: boolean) =>
    Float32Array.from(bass, (_, i) =>
      Math.floor(i / 2000) % 4 === 3 && (!once || i < 8000) ? 0.123 : 0.1,
    )
  const picking = pickingPattern(bass, harmony(false), 0.25, count)!
  expect(picking.offset).toBe(3)
  expect(picking.lines[1]!.strum.flatMap((v, i) => (v > 0 ? [i] : []))).toEqual([3, 5, 7])
  expect(pickingPattern(bass, harmony(true), 0.25, count)?.offset).toBe(0)
})

test('小节线后的第四拍用上一和弦，换气让位，钢琴余音只延到下次触键附近', () => {
  const bars = ['C', 'D', 'F'].map((symbol) => ({
    symbol,
    chorus: true,
    beatOffset: 3,
    carry: 3,
    strum: [0, 0, 0, 68, -1, 51, -1, 58],
    pattern: 'loop' as const,
    pitches: [60, null, null, null, null, null, null, null],
    strengths: [60],
  }))
  phraseEndings(bars, [note(60, 0.75, 3.6)], 0.25, 3, [47, 50, 0])
  expect(bars[1]!.strum.slice(0, 3)).toEqual([0, 47, -1])
  expect(bars[2]!.strum.slice(0, 3)).toEqual([0, 0, 0])
  const song = arrange({
    bpm: 120,
    title: '移拍',
    author: '测试',
    sections: [{ name: '副歌', chorus: true, bars }],
  })
  const fourth = song.vocal.measures[1]!.find((n) => n.offset === 1)!
  expect(fourth.key.midi).toBe(48)
  const prior = song.vocal.measures[0]!.at(-1)!
  expect(song.vocal.pianoPedal?.[prior.index]).toBeCloseTo(0.25 + 0.3)
  expect(arrange(pack(unpack(song))).vocal.notes).toEqual(song.vocal.notes)
  bars[0]!.carry = 4
  expect(() =>
    arrange({ bpm: 120, title: '移拍', author: '测试', sections: [{ name: '副歌', bars }] }),
  ).toThrow('弹唱延音')
})
