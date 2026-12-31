import { afterEach, expect, test, vi } from 'vitest'
import * as vowel from '../../../src/transcribe/vocal/vowel'
import {
  innerAttacks,
  keyEvidence,
  verificationRanges,
} from '../../../src/transcribe/pitch/keyEvidence'
import { alignEntries } from '../../../src/transcribe/vocal/entries'
import { reviewVoice } from '../../../src/transcribe/vocal/reviewVoice'
import { joinRepeatedTakes, repeatedAttack } from '../../../src/transcribe/layers/repeatedTake'
import { upperLine } from '../../../src/transcribe/layers/upperLine'

const note = (midi: number, start: number, end: number) => ({ midi, start, end })
const frame = (time: number) => Math.round((time * 22050) / 256)
const frames = frame(3)

// 直接构造两张概率表，不使用录音、歌词或用户曲谱。
function observations() {
  const map = new Uint8Array(2 * 88 * frames)
  function mark(midi: number, start: number, end: number, value: number, onset = 0) {
    const key = midi - 21
    for (let i = frame(start); i < frame(end); i++) map[i * 88 + key] = value
    map[(frames + frame(start)) * 88 + key] = onset
  }
  return { map, mark }
}

const smooth = { dip: 0.88, change: 0.21, ratio: 1, conf: 0.97 }
const stable = () => 1
const boundary = () => smooth

afterEach(() => vi.restoreAllMocks())

test('同一录音里短音和落点都有起音才保护短音，滑过或只有相似节拍不算', () => {
  const { map, mark } = observations()
  mark(60, 0.2, 0.36, 132, 204)
  mark(62, 0.36, 0.74, 197, 205)
  const first = note(60, 0.2, 0.36)
  const other = note(60, 3.41, 3.55)
  const pcm = new Float32Array(32000)
  for (let i = 1600; i < 2880; i++) {
    pcm[i] = Math.sin(i * i * 0.01)
    pcm[i + 25602] = pcm[i]! * 0.8
  }
  vi.spyOn(vowel, 'glideColor').mockReturnValue(0.2)
  const glide = (start: number) => {
    const pitch = (i: number) =>
      i < start ? 59 : i < 33 ? 60 : Math.min(62, 60.4 + (i - 33) * 0.4)
    return reviewVoice(map, pitch, stable, stable, boundary, 0.2).glide(
      first,
      note(62, 0.36, 0.74),
      pcm,
      () => repeatedAttack(pcm, first, other, 0.2),
    )
  }
  expect(glide(25)).toBe(false)
  expect(glide(30)).toBe(true)
  mark(60, 0.2, 0.36, 132, 70)
  expect(glide(25)).toBe(true)
  mark(60, 0.2, 0.36, 132, 204)
  expect(repeatedAttack(pcm, first, { ...other, midi: 61 }, 0.2)).toBe(false)
  pcm.fill(0, 25000)
  expect(glide(25)).toBe(true)
})

test('下行短尾音要同时盖过低声部和旧音，保护未换声的长音、真实跳进和不完整证据', () => {
  const high = note(65, 0.2, 0.4)
  const low = note(60, 0.4, 0.6)
  const long = [note(65, 0.2, 0.6)]
  const { map, mark } = observations()
  mark(65, 0.2, 0.4, 198, 205)
  mark(60, 0.4, 0.6, 65, 120)
  mark(63, 0.4, 0.5, 126, 212)
  const resolve = (line: typeof long, harmonic = true, drop = true) => {
    const pitch = Float32Array.from({ length: 70 }, (_, i) => (i < 40 || !drop ? 65 : 60))
    const pcm = Float32Array.from({ length: 5600 }, (_, i) => {
      if (i < 3200 || i >= 4000) return 0
      const angle = (2 * Math.PI * 311.13 * i) / 8000
      return 0.14 * Math.sin(angle) + (harmonic ? 0.08 * Math.sin(2 * angle) : 0)
    })
    const notes = alignEntries(line, 0.2, map, (i) => pitch[i]!, stable, pitch, pcm, stable)
    return { notes, pitch }
  }
  const fixed = [high, { ...low, midi: 63 }]
  expect(resolve(long).notes).toEqual(fixed)
  const corrected = resolve([high, low])
  expect(corrected.notes).toEqual(fixed)
  expect(corrected.pitch[44]).toBe(0)
  expect(resolve(long, true, false).notes).toEqual(long)
  expect(resolve([high, low], false).notes).toEqual([high, low])
  mark(60, 0.4, 0.6, 188, 202)
  expect(resolve([high, low]).notes).toEqual([high, low])
  mark(60, 0.4, 0.6, 65, 120)
  mark(63, 0.4, 0.5, 126, 0)
  expect(resolve(long).notes).toEqual(long)
})

test('连着滑向长音时等两个模型都确认换键，保留休止和有独立起音的字头', () => {
  function resolve(gap = 0, earlyAttack = 0, held = true) {
    const { mark, map } = observations()
    mark(60, 0.1, 0.52, 181)
    mark(62, 0.4, 0.52, 25, earlyAttack)
    mark(62, 0.52, 1, 201, 190)
    const input = [note(60, 0.1, 0.4 - gap), note(62, 0.4, 1)]
    return alignEntries(
      input,
      0.2,
      map,
      (i) => (i < (held ? 54 : 40) ? 60 : 62),
      stable,
      new Float32Array(120),
      new Float32Array(9600),
      stable,
    )
  }
  expect(resolve()).toEqual([note(60, 0.1, 0.52), note(62, 0.52, 1)])
  expect(resolve(0.04)[1]!.start).toBe(0.4)
  expect(resolve(0, 180)[1]!.start).toBe(0.4)
  expect(resolve(0, 0, false)[1]!.start).toBe(0.4)
})

test('短字下行需同时听到低音的基频、倍频及独立起音，保留落点的再击', () => {
  function resolve(root: boolean, harmonic: boolean, onset: number) {
    const { map, mark } = observations()
    mark(67, 0.1, 0.7, 191)
    mark(67, 0.7, 0.9, 50, 52)
    mark(60, 0.7, 0.9, 42, onset)
    mark(60, 0.9, 1.24, 181, 212)
    const input = [note(67, 0.1, 0.7), note(67, 0.7, 0.9), note(60, 0.9, 1.24)]
    const pcm = new Float32Array(11200)
    for (let i = 5600; i < 6300; i++) {
      const phase = (2 * Math.PI * 261.63 * i) / 8000
      pcm[i] = (root ? 0.1 * Math.sin(phase) : 0) + (harmonic ? 0.06 * Math.cos(phase * 2) : 0)
    }
    return alignEntries(
      input,
      0.2,
      map,
      (i) => (i < 90 ? 67 : 60),
      stable,
      new Float32Array(140),
      pcm,
      stable,
    )
  }
  expect(resolve(true, true, 150)).toEqual([
    note(67, 0.1, 0.7),
    note(60, 0.7, 0.9),
    note(60, 0.9, 1.24),
  ])
  expect(resolve(false, true, 150)[1]!.midi).toBe(67)
  expect(resolve(true, false, 150)[1]!.midi).toBe(67)
  expect(resolve(true, true, 36)[1]!.midi).toBe(67)
})

test('成对的衰减回声才省去，重新发声、未衰减或错开的短音照常保留', () => {
  const line = [note(58, 0.2, 0.4), note(60, 0.4, 0.6), note(58, 0.6, 0.8), note(60, 0.8, 1)]
  const resolve = (amount: number, onset: number, move = 0) => {
    const { map, mark } = observations()
    mark(58, 0.6, 0.8, 40, onset)
    mark(60, 0.8, 1, 40, 50)
    const pcm = new Float32Array(8000)
    for (let i = 1600; i < 4800; i++) {
      pcm[i] = ((i * 19) % 127) / 127 - 0.5
      if (i + move < 4800) pcm[i + 3200 + move] = pcm[i]! * amount
    }
    return joinRepeatedTakes(line, 0.2, pcm, map, () => 60, stable)
  }
  expect(resolve(0.62, 50)).toEqual(line.slice(0, 2))
  expect(resolve(1, 50)).toEqual(line)
  expect(resolve(0.62, 193)).toEqual(line)
  expect(resolve(0.62, 50, 2)).toEqual(line)
})

test('齐唱中的两次独立换字保留在原键，孤立峰、倍频和渐强不重击', () => {
  const edge = vi.spyOn(vowel, 'vowelBoundary').mockImplementation((_pcm, _key, at) => ({
    at,
    change: 0.34,
  }))
  const line = [note(60, 0.15, 0.4), note(60, 0.4, 1.15)]
  const resolve = (lower = true, both = true, peaks = [0.65, 0.9]) => {
    const { map, mark } = observations()
    for (const key of [60, 48]) {
      mark(key, 0.2, 1.3, 155)
      if (key === 48 && !lower) continue
      for (const at of peaks) mark(key, at, at + 0.02, 155, 148)
    }
    return alignEntries(
      line.map((n) => ({ ...n })),
      0.25,
      map,
      (i) => (both && i >= 70 && i < 88 ? 48 : 60),
      stable,
      new Float32Array(150).fill(60),
      new Float32Array(12000),
      stable,
    )
  }
  const result = resolve()
  expect(result.map((n) => n.midi)).toEqual([60, 60, 60, 60])
  expect(result.map((n) => n.start)).toEqual([0.15, 0.4, 0.65, 0.91])
  expect(result.at(-1)!.end).toBe(1.15)
  expect(result.slice(0, -1).map((n) => n.end)).toEqual(result.slice(1).map((n) => n.start))
  expect(resolve(false)).toEqual(line)
  expect(resolve(true, false)).toEqual(line)
  expect(resolve(true, true, [0.65])).toEqual(line)
  expect(resolve(true, true, [0.58, 0.91])).toEqual(line)
  edge.mockReturnValue({ at: 65, change: 0.03 })
  expect(resolve()).toEqual(line)
})

test('渐弱的滑尾需要两个模型都确认落点，不能被末尾无声帧和单帧响峰拉走', () => {
  const { map, mark } = observations()
  mark(62, 0.2, 0.4, 58)
  mark(61, 0.2, 0.4, 106)
  const resolve = (fading: boolean, pitch = 61.2) =>
    reviewVoice(
      map,
      () => pitch,
      (i) => (i < 36 ? 0.9 : 0),
      stable,
      boundary,
      0.25,
    ).center(62, 20, 40, fading)
  expect(resolve(true)).toBe(61)
  expect(resolve(false)).toBe(62)
  expect(resolve(true, 61.8)).toBe(62)
  mark(61, 0.2, 0.4, 82)
  mark(61, 0.29, 0.3, 210)
  expect(resolve(true)).toBe(62)
})

test('大跳越过长音后，只有短落点和回到长音都唱稳才分开同键', () => {
  const { map, mark } = observations()
  mark(60, 0.6, 0.88, 91)
  mark(59, 0.6, 0.88, 126)
  const line = [note(67, 0.1, 0.6), note(60, 0.6, 0.88), note(60, 0.88, 1.4)]
  const resolve = (middle = 59.2, landing = 60, key = 0.48, transition = 65) =>
    alignEntries(
      line,
      0.24,
      map,
      (i) => (i < 60 ? 67 : i < 63 ? transition : i < 88 ? middle : landing),
      stable,
      new Float32Array(170),
      new Float32Array(13600),
      () => key,
    )
  expect(resolve()).toEqual([note(67, 0.1, 0.63), note(59, 0.63, 0.88), line[2]])
  expect(resolve(60)[1]!.midi).toBe(60)
  expect(resolve(59.1, 58)[1]!.midi).toBe(60)
  expect(resolve(59.1, 60, 0)[1]!.midi).toBe(60)
  expect(resolve(59.1, 60, 0.48, 60)).toEqual(line)
  mark(59, 0.6, 0.88, 83)
  expect(resolve()[1]!.midi).toBe(60)
  expect(line[0]!.end).toBe(0.6)
  expect(line[1]).toEqual(note(60, 0.6, 0.88))
})

test('弱音快速滑向稍长的落点时合为一键，独立发声或音高阶跃时保留两键', () => {
  const { map, mark } = observations()
  mark(60, 0.2, 0.36, 65, 83)
  mark(62, 0.36, 0.58, 185, 198)
  const color = vi.spyOn(vowel, 'glideColor').mockReturnValue(0.2)
  const glide = (pitch: (i: number) => number, dip = 0.58) =>
    reviewVoice(map, pitch, stable, stable, () => ({ ...smooth, dip }), 0.25).glide(
      note(60, 0.2, 0.36),
      note(62, 0.36, 0.58),
      new Float32Array(0),
    )
  const rise = (i: number) => (i < 28 ? 59 : i < 33 ? 60 : i < 36 ? 60.2 + 0.3 * (i - 33) : 62)
  expect(glide(rise)).toBe(true)
  expect(glide(rise, 0.3)).toBe(false)
  expect(glide((i) => (i < 36 ? 59 : 62))).toBe(false)
  expect(glide((i) => (i < 34 ? 60 : rise(i)))).toBe(false)
  color.mockReturnValue(0.55)
  expect(glide(rise)).toBe(false)
})

test.each([1, -1])('一字内连续滑向主音时省去经过键，方向 %i', (direction) => {
  const { map, mark } = observations()
  const key = 60 + direction * 2
  // 上行的两个音几乎等长，下行只复核很短的滑入。
  const start = direction > 0 ? 0.2 : 0.29
  const end = direction > 0 ? 0.62 : 0.92
  const first = note(60, start, 0.4)
  const second = note(key, 0.4, end)
  mark(60, start, 0.4, 86, 154)
  mark(key, 0.4, end, 190, 181)
  const color = vi.spyOn(vowel, 'glideColor').mockReturnValue(0.23)
  const slide = (i: number) => 60 + direction * Math.max(0, Math.min(2, 0.4 * (i - 37)))
  const pitch = (i: number) => (i < 35 ? 60 - direction : slide(i))
  const testGlide = (f = pitch, confidence: (i: number) => number = stable) =>
    reviewVoice(map, f, confidence, stable, boundary, 30 / 152).glide(
      first,
      second,
      new Float32Array(0),
    )
  expect(verificationRanges([first, second], 152, 0).singing.some(([, t]) => t > 0.4)).toBe(true)
  expect(testGlide()).toBe(true)
  expect(testGlide(slide)).toBe(false)
  expect(testGlide(pitch, (i: number) => (i === 40 ? 0.3 : 1))).toBe(false)
  expect(testGlide((i) => (i < 40 ? 60 - direction : key))).toBe(false)
  color.mockReturnValue(0.55)
  expect(testGlide()).toBe(false)
})

test('同音的新起音和换字错开时，还要核对最终落键位置的元音变化', () => {
  const { map, mark } = observations()
  const n = note(60, 0.2, 0.68)
  mark(60, 0.2, 0.68, 183, 220)
  mark(60, 0.44, 0.67, 196, 205)
  const change = vi.spyOn(vowel, 'vowelBoundary').mockImplementation((_, _key, t) => ({
    at: 46,
    change: t === 44 ? 0.39 : 0.2,
  }))
  vi.spyOn(vowel, 'glideColor').mockReturnValue(0.42)
  const split = () =>
    alignEntries(
      [n],
      0.25,
      map,
      () => 60,
      stable,
      new Float32Array(110),
      new Float32Array(8000),
      stable,
    )
  expect(split()).toEqual([n])
  change.mockReturnValue({ at: 46, change: 0.38 })
  expect(split()).toEqual([note(60, 0.2, 0.45), note(60, 0.45, 0.68)])
})

test('闭口到元音只敲一次，前面另有元音且连续发声时才把同键再次落下', () => {
  const { map, mark } = observations()
  const n = note(60, 0.2, 1.02)
  mark(60, 0.2, 1.02, 186, 203)
  mark(60, 0.6, 1.02, 181, 205)
  const pcm = repeatedInput()
  const initial = pcm.slice().fill(0.28, 0, 4800)
  const reopened = pcm.slice().fill(0.28, 3600, 4800)
  const breath = reopened.slice().fill(0, 2850, 3260)
  const split = (data: Float32Array) =>
    alignEntries([n], 0.2, map, () => 60, stable, new Float32Array(110), data, stable)
  expect(vowel.nasalOpening(initial, 20, 60)).toBe('initial')
  expect(vowel.nasalOpening(reopened, 20, 60)).toBe('reopened')
  expect(vowel.nasalOpening(breath, 20, 60)).toBeUndefined()
  expect(vowel.nasalOpening(reopened.subarray(0, 5000), 20, 60)).toBeUndefined()
  vi.spyOn(vowel, 'glideColor').mockReturnValue(0.42)
  const color = vi.spyOn(vowel, 'vowelBoundary').mockReturnValue({ at: 60, change: 0.52 })
  expect(split(initial)).toEqual([n])
  color.mockReturnValue({ at: 60, change: 0.08 })
  expect(split(reopened)).toEqual([note(60, 0.2, 0.6), note(60, 0.6, 1.02)])
  expect(split(breath)).toEqual([n])
  mark(60, 0.6, 1.02, 181, 100)
  expect(split(reopened)).toEqual([n])
})

test('半音连唱要有先后两个字头和交替的稳定音高，持续和声和滑音不分键', () => {
  const { map, mark } = observations()
  const n = note(60, 0.2, 0.64)
  mark(60, 0.2, 0.64, 64, 90)
  mark(61, 0.2, 0.42, 169, 207)
  mark(60, 0.42, 0.64, 196, 221)
  const split = (head = 61) =>
    alignEntries(
      [n],
      0.22,
      map,
      (i) => (i < 42 ? head : 60),
      stable,
      new Float32Array(110),
      new Float32Array(8100),
      stable,
    )
  const color = vi.spyOn(vowel, 'glideColor').mockReturnValue(0.35)
  vi.spyOn(vowel, 'vowelBoundary').mockReturnValue({ at: 42, change: 0.33 })
  expect(split()).toEqual([note(61, 0.2, 0.42), note(60, 0.42, 0.64)])
  expect(split(60)).toEqual([n])
  color.mockReturnValue(0.12)
  expect(split()).toEqual([n])
  color.mockReturnValue(0.35)
  mark(61, 0.42, 0.64, 150)
  expect(split()).toEqual([n])
})

test('弱字头连续滑向长音时容许轻微音色变化，换气和独立短音都保留', () => {
  const { map, mark } = observations()
  mark(58, 0.3, 0.45, 75, 90)
  mark(60, 0.45, 0.9, 198, 200)
  vi.spyOn(vowel, 'glideColor').mockReturnValue(0.33)
  const pitch = (i: number) => (i < 35 ? 57 : i <= 40 ? 58 : Math.min(60, 58 + 0.25 * (i - 40)))
  const glide = (dip: number, contour = pitch) =>
    reviewVoice(map, contour, stable, stable, () => ({ ...smooth, dip }), 0.25).glide(
      note(58, 0.3, 0.45),
      note(60, 0.45, 0.9),
      new Float32Array(0),
    )
  expect(glide(0.61)).toBe(true)
  expect(glide(0.59)).toBe(false)
  expect(glide(0.7, (i) => (i < 40 ? 58 : pitch(i)))).toBe(false)
  mark(58, 0.3, 0.45, 143)
  expect(glide(0.7)).toBe(false)
})

test('用持续主音接住同时开口的短和声，独立再起和隔开的两个音不合并', () => {
  const { map, mark } = observations()
  const high = note(65, 0.2, 0.32)
  const main = note(61, 0.32, 0.8)
  const pitch = new Float32Array(100).fill(61)
  const run = (next = main) =>
    alignEntries(
      [high, next],
      0.2,
      map,
      (i) => (i < 32 ? 65 : 61),
      stable,
      pitch,
      new Float32Array(0),
      stable,
    )
  const range = verificationRanges([high, main], 120, 0).singing[0]!
  expect(range[0]).toBe(0.2)
  expect(range[1]).toBeCloseTo(0.68)
  mark(65, 0.2, 0.32, 148, 204)
  mark(61, 0.32, 0.8, 190, 61)
  expect(run()).toEqual([high, main])
  mark(61, 0.2, 0.32, 169, 218)
  pitch.fill(65, 20, 32)
  expect(run()).toEqual([note(61, 0.2, 0.8)])
  expect(pitch[22]).toBe(0)
  expect(pitch[32]).toBe(61)
  expect(run({ ...main, start: 0.5 })).toHaveLength(2)
  mark(61, 0.32, 0.8, 190, 203)
  expect(run()).toEqual([high, main])
})

test('滑过的弱低音只有在后面确有两次发声时才允许重新分配两次按键', () => {
  const { map, mark } = observations()
  const pair = [note(50, 0.1, 0.28), note(54, 0.28, 0.55), note(56, 0.64, 0.83)]
  const check = (low = false) =>
    alignEntries(
      pair,
      0.22,
      map,
      (i) => (i < 28 ? (low ? 50 : 47) : i < 46 ? 54 : 56),
      stable,
      new Float32Array(100),
      new Float32Array(0),
      stable,
    )
  mark(50, 0.1, 0.28, 35, 55)
  mark(54, 0.28, 0.46, 178, 203)
  mark(56, 0.28, 0.44, 23)
  mark(56, 0.44, 0.55, 181, 83)
  expect(check()).toEqual(pair)
  mark(56, 0.44, 0.55, 181, 221)
  expect(check()).toEqual([note(54, 0.24, 0.44), note(56, 0.44, 0.55), pair[2]])
  expect(check(true)).toEqual(pair)
  mark(50, 0.1, 0.28, 187, 222)
  expect(check()).toEqual(pair)
})

test('调外滑入要有连续基频、独立起音与调内落点的共同证据，稳定变化音照常弹奏', () => {
  const { map, mark } = observations()
  const input = [note(66, 0.1, 0.36)]
  const testKey = (start: number, scale: (key: number) => number = (k) => (k === 67 ? 0.45 : 0)) =>
    alignEntries(
      input,
      0.23,
      map,
      (i) => (i < start ? 66 : 67),
      stable,
      new Float32Array(40),
      new Float32Array(0),
      scale,
    )
  mark(66, 0.1, 0.36, 140, 157)
  expect(testKey(18)).toEqual(input)
  mark(67, 0.18, 0.36, 182, 201)
  expect(testKey(18)).toEqual([note(67, 0.1, 0.36)])
  expect(testKey(25)).toEqual(input)
  expect(testKey(18, () => 0)).toEqual(input)
  expect(testKey(18, stable)).toEqual(input)
})

test('同键连唱只取中间的新起音峰，响度的波动和模型边界不能凭空增加按键', () => {
  const { map, mark } = observations()
  const n = note(60, 0.2, 0.68)
  mark(60, 0.2, 0.68, 183, 220)
  mark(60, 0.44, 0.67, 196, 205)
  mark(60, 0.67, 0.68, 121, 209)
  expect(innerAttacks(map, n, 0.14)).toEqual([44])
  expect(innerAttacks(map, note(60, 3.2, 3.7), 0.14)).toEqual([])
  expect(verificationRanges([n], 120, 0, stable).singing).toEqual([[0.2, 0.68]])
  const flat = new Float32Array(8000).fill(0.02)
  flat.fill(0.12, 3520)
  expect(
    alignEntries([n], 0.25, map, () => 60, stable, new Float32Array(100), flat, stable),
  ).toEqual([n])
  // 用两段频谱不同的测试数据表示连续开口。换字后仍要保留原来的结束位置。
  const change = repeatedInput().subarray(0, 8000)
  for (let i = 1; i < 3520; i++) change[i] = change[i - 1]! * 0.96 + change[i]! * 0.04
  const split = alignEntries(
    [n],
    0.25,
    map,
    () => 60,
    stable,
    new Float32Array(100),
    change,
    stable,
  )
  expect(split).toHaveLength(2)
  expect(split[0]!.start).toBe(n.start)
  expect(split[1]!.start).toBe(split[0]!.end)
  expect(split[1]!.end).toBe(n.end)
})

// 只用确定性的无调性测试数据。两段相隔两小节，第二段有两个采样的偏移。
function repeatedInput() {
  const pcm = new Float32Array(3 * 8000)
  let state = 7
  for (let j = 1; j < 8000; j++) {
    state = (state * 16807) % 2147483647
    pcm[j] = state / 2147483647 - 0.5
    pcm[j + 16002] = pcm[j]! * 0.7
  }
  return pcm
}

test('叠唱中的同键短音须有独立谱峰和实际基频，保护真同音和原来的连续音高', () => {
  const { map, mark } = observations()
  const line = [note(64, 0.2, 0.45), note(64, 0.45, 0.7)]
  const pcm = Float32Array.from(
    { length: 8000 },
    (_, i) => Math.sin((2 * Math.PI * 293.66 * i) / 8000) * 0.12,
  )
  mark(64, 0.2, 0.45, 32)
  mark(62, 0.2, 0.45, 116, 153)
  const curve = new Float32Array(80).fill(64)
  curve[37] = 62.3
  const raw = (i: number): number => (i < 27 ? 52 : 62)
  const join = (f = raw) => joinRepeatedTakes(line, 0.2, pcm, map, f, stable, curve)
  expect(join(() => 62)).toEqual(line)
  expect(join((i) => (i < 27 ? 52 : 64))).toEqual(line)
  expect(curve[30]).toBe(64)
  expect(join()).toEqual([note(62, 0.2, 0.45), line[1]])
  expect(curve[30]).toBeCloseTo(62, 1)
  expect(curve[37]).toBeCloseTo(62.3)
  expect(line[0]!.midi).toBe(64)
  mark(64, 0.2, 0.45, 120)
  expect(join()).toEqual(line)
  mark(64, 0.2, 0.45, 32)
  pcm.fill(0)
  expect(join()).toEqual(line)
})

test('八度叠唱须两层起音、实测上声部和前后走向都支持才保留经过音', () => {
  const { map, mark } = observations()
  const line = [note(61, 0.1, 0.3), note(63, 0.3, 0.48), note(63, 0.48, 0.72)]
  const pcm = Float32Array.from(
    { length: 8000 },
    (_, i) => Math.sin((2 * Math.PI * 293.66 * i) / 8000) * 0.15,
  )
  mark(63, 0.3, 0.48, 46, 82)
  mark(62, 0.3, 0.48, 55, 177)
  mark(51, 0.3, 0.48, 63, 116)
  mark(50, 0.3, 0.48, 96, 180)
  const join = (lower = 50, notes = line) =>
    joinRepeatedTakes(notes, 0.21, pcm, map, () => lower, stable)
  expect(join()[1]!.midi).toBe(62)
  expect(join(51)).toEqual(line)
  expect(join(50, line.slice(1))).toEqual(line.slice(1))
  mark(50, 0.3, 0.48, 96, 122)
  expect(join()).toEqual(line)
  mark(50, 0.3, 0.48, 96, 180)
  mark(62, 0.3, 0.48, 55, 112)
  expect(join()).toEqual(line)
  mark(62, 0.3, 0.48, 55, 177)
  pcm.fill(0)
  expect(join()).toEqual(line)
})

test('叠唱大跳前的上行短音同时核对本地起音和同次录音的两段波形', () => {
  const { map, mark } = observations()
  const pcm = repeatedInput()
  for (let j = 1600; j < 3040; j++) {
    pcm[j] = Math.sin((2 * Math.PI * 293.66 * j) / 8000) * 0.16
    pcm[j + 16002] = pcm[j]! * 0.6
  }
  const input = [
    note(62, 0.2, 0.38),
    note(67, 0.38, 0.76),
    note(60, 2, 2.2),
    note(60, 2.2, 2.38),
    note(67, 2.38, 2.76),
  ]
  mark(60, 2.2, 2.38, 30)
  mark(62, 2.2, 2.38, 65, 163)
  const join = (notes = input) =>
    joinRepeatedTakes(notes, 0.125, pcm, map, (i) => (i < 228 ? 48 : 62), stable)
  expect(join()[3]).toEqual(note(62, 2.2, 2.38))
  expect(join(input.slice(2))).toEqual(input.slice(2))
  mark(62, 2.2, 2.38, 65, 30)
  expect(join()).toEqual(input)
  mark(62, 2.2, 2.38, 65, 163)
  pcm.fill(0, 3040, 6100)
  expect(join()).toEqual(input)
})

test('叠唱只在本次字头持续含有上声部且同一录音对齐时收回低声部的误击', () => {
  const { map, mark } = observations()
  const pcm = repeatedInput()
  const input = [
    note(65, 0.26, 0.56),
    note(58, 2.1, 2.29),
    note(58, 2.29, 2.4),
    note(65, 2.4, 2.56),
  ]
  const join = (key = 46) => joinRepeatedTakes(input, 0.125, pcm, map, () => key, stable)
  mark(58, 2.29, 2.4, 78, 193)
  mark(65, 2.4, 2.56, 165, 136)
  expect(join()).toEqual(input)
  mark(65, 2.26, 2.4, 147)
  expect(join()).toEqual([input[0], note(58, 2.1, 2.26), note(65, 2.26, 2.56)])
  expect(input[1]!.end).toBe(2.29)
  expect(join(58)).toEqual(input)
  mark(65, 2.3, 2.32, 23)
  expect(join()).toEqual(input)
  mark(65, 2.3, 2.32, 147)
  pcm.fill(0, 2.29 * 8000, 2.4 * 8000)
  expect(join()).toEqual(input)
})

test('只有同一录音中的弱滑入和衰减尾音合回单键，清晰的再次起音保留', () => {
  const { map, mark } = observations()
  const pcm = repeatedInput()
  const ref = note(62, 0.2, 0.45)
  const pickup = [ref, note(60, 2.2, 2.31), note(62, 2.31, 2.45)]
  const ending = [ref, note(62, 2.2, 2.34), note(62, 2.34, 2.45)]
  const join = (n: typeof pickup) => joinRepeatedTakes(n, 0.125, pcm, map, () => 0, stable)
  mark(60, 2.2, 2.31, 32)
  mark(62, 2.31, 2.45, 145)
  expect(join(pickup)).toEqual([ref, note(62, 2.2, 2.45)])
  expect(join(pickup.slice(1))).toEqual(pickup.slice(1))
  mark(60, 2.2, 2.31, 158)
  expect(join(pickup)).toEqual(pickup)
  mark(62, 2.2, 2.34, 184)
  mark(62, 2.34, 2.45, 59, 25)
  expect(join(ending)).toEqual([ref, note(62, 2.2, 2.45)])
  mark(62, 2.34, 2.45, 59, 183)
  expect(join(ending)).toEqual(ending)
})

test('按整曲时间取两张概率表，越界、空窗和没有该键的时段都不提供依据', () => {
  const { map, mark } = observations()
  mark(21, 0, 0.15, 128, 250)
  mark(108, 1.62, 1.76, 200, 220)
  mark(108, 1.76, 1.95, 153, 252)
  expect(keyEvidence(map, 21, 0, 0.1)?.onset).toBeCloseTo(250 / 255)
  expect(keyEvidence(map, 108, 1.64, 1.9)?.onset).toBeCloseTo(220 / 255)
  expect(keyEvidence(map, 108, 1.77, 1.91)?.mean).toBeCloseTo(153 / 255)
  expect(keyEvidence(map, 108, 0.2, 0.6)).toBeUndefined()
  expect(keyEvidence(map, 20, 1.63, 1.8)).toBeUndefined()
  expect(keyEvidence(map, 109, 0, 0.2)).toBeUndefined()
  expect(keyEvidence(map, 21, 3.2, 4)).toBeUndefined()
  expect(keyEvidence(map, 21, 0, 0.3)).toBeUndefined()
})

test('只复核相邻音、同键和短滑音，伴奏只送前奏与足够长的空档', () => {
  const notes = [
    note(64, 4, 4.5),
    note(60, 4.5, 4.65),
    note(62, 4.65, 5.2),
    note(66, 8, 8.4),
    note(66, 8.4, 8.8),
  ]
  const ranges = verificationRanges(notes, 120, 4)
  expect(ranges.singing).toEqual([
    [4.5, 4.9],
    [8, 8.4],
    [8.4, 8.8],
  ])
  expect(ranges.instrumental).toEqual([
    [0, 4],
    [5.2, 8],
  ])
  expect(verificationRanges([note(60, 0, 2)], 120, 0)).toEqual({ singing: [], instrumental: [] })
})

test('同键中间唱稳的邻音需要两种模型同时支持，不能单凭伴唱改键', () => {
  const { map, mark } = observations()
  const review = (midi: number) =>
    reviewVoice(map, () => midi, stable, stable, boundary, 0.25).center(60, 20, 49)
  mark(60, 0.2, 0.49, 75)
  expect(review(61)).toBe(60)
  mark(61, 0.2, 0.49, 171)
  expect(review(60)).toBe(60)
  expect(review(61)).toBe(61)
  expect(review(62)).toBe(60)
})

test('叠唱短暂改道要求两个声部同时有声，转音和重新咬字保留', () => {
  const { map, mark } = observations()
  const prev = note(60, 0, 0.3),
    n = note(64, 0.3, 0.45),
    next = note(60, 0.45, 0.8)
  const review = reviewVoice(map, () => 64, stable, stable, boundary, 0.25)
  const crossing = () => review.crossing(prev, n, next)
  expect(verificationRanges([prev, n, next], 120, 0).singing[0]).toEqual([prev.end - 0.25, 0.7])
  mark(60, 0, 0.3, 183, 205)
  mark(64, 0.3, 0.45, 196, 199)
  mark(60, 0.45, 0.8, 171, 110)
  expect(crossing()).toBe(false)
  mark(60, 0.3, 0.45, 182)
  expect(crossing()).toBe(true)
  mark(60, 0.45, 0.8, 171, 220)
  expect(crossing()).toBe(false)
  mark(60, 0.45, 0.8, 171, 110)
  mark(60, 0.35, 0.38, 16)
  expect(crossing()).toBe(false)
})

test('气口后的滑入要有连续音高和落点支持，清楚唱稳的弱起仍独立落键', () => {
  const { map, mark } = observations()
  const review = reviewVoice(map, () => 61, stable, stable, boundary, 0.25)
  const check = () =>
    review.scoop(note(57, 0, 0.2), note(60, 0.3, 0.45), note(62, 0.45, 0.88), 30, 45)
  mark(60, 0.3, 0.45, 54, 86)
  mark(61, 0.3, 0.45, 146, 192)
  expect(check()).toBe(false)
  mark(62, 0.45, 0.88, 174, 194)
  expect(check()).toBe(true)
  mark(60, 0.3, 0.45, 139, 182)
  expect(check()).toBe(false)
})

test('句末轻轻下滑再失声时不反复敲邻键，回到原音且唱稳时保留', () => {
  const { map, mark } = observations()
  const level = (i: number) => (i < 50 ? 1 : i < 70 ? 0.65 : 0.5)
  const check = (f: number) =>
    reviewVoice(map, () => f, stable, level, boundary, 0.25).fadingTurn(
      note(60, 0, 0.5),
      note(59, 0.5, 0.7),
      note(60, 0.7, 1.1),
    )
  mark(59, 0.5, 0.7, 94, 140)
  mark(60, 0.7, 1.1, 56, 86)
  expect(check(59)).toBe(true)
  expect(check(60)).toBe(false)
  mark(60, 0.7, 1.1, 56, 208)
  expect(check(59)).toBe(false)
})

test('同一字的弱滑入落在元音主键上，两次清楚开口或独立起音保持分开', () => {
  const { map, mark } = observations()
  mark(58, 0.3, 0.45, 56, 110)
  mark(60, 0.45, 0.9, 177, 205)
  const slide = (pause = false) => {
    const score = reviewVoice(
      map,
      () => 60,
      stable,
      stable,
      (i) => (i === 30 || pause ? { ...smooth, dip: 0.19, change: 0.65 } : smooth),
      0.25,
    )
    return score.slide(note(62, 0, 0.3), note(58, 0.3, 0.45), note(60, 0.45, 0.9), 30, 45, 32)
  }
  expect(slide()).toBe('vowel')
  expect(slide(true)).toBeUndefined()
  mark(58, 0.3, 0.45, 171, 213)
  expect(slide()).toBeUndefined()
})

test('同键弱尾声只合并回声，清晰起音和静音后的再入保留', () => {
  const { map, mark } = observations()
  const review = reviewVoice(
    map,
    () => 60,
    stable,
    (i) => (i < 50 ? 0.6 : 0.2),
    boundary,
    0.25,
  )
  const prev = note(60, 0, 0.5),
    next = note(60, 0.5, 0.8)
  expect(review.echo(prev, next, 50, 80)).toBe(false)
  mark(60, 0.5, 0.8, 58, 66)
  expect(review.echo(prev, next, 50, 80)).toBe(true)
  expect(review.echo({ ...prev, end: 0.3 }, next, 50, 80)).toBe(false)
  mark(60, 0.5, 0.8, 58, 214)
  expect(review.echo(prev, next, 50, 80)).toBe(false)
})

test('同音长尾末端混入下一字时保留延音，独立开口与换气仍分键', () => {
  const { map, mark } = observations()
  mark(60, 0.7, 1, 60, 62)
  const fading = (i: number): number => (i < 70 || i >= 98 ? 0.6 : 0.18)
  const echo = (level = fading, confidence: (i: number) => number = stable) =>
    reviewVoice(
      map,
      () => 60,
      confidence,
      level,
      () => ({ ...smooth, dip: 0.6 }),
      0.22,
    ).echo(note(60, 0, 0.7), note(60, 0.7, 1), 70, 100)
  expect(echo()).toBe(true)
  expect(echo((i) => (i === 90 ? 0.37 : fading(i)))).toBe(false)
  expect(echo(fading, (i) => (i === 70 ? 0.25 : 1))).toBe(false)
  mark(60, 0.7, 1, 60, 100)
  expect(echo()).toBe(false)
})

test('回声上的错位按键仅能移到原声确实离开又回到主音的两处起音', () => {
  const { map, mark } = observations()
  const turn = (span: number) =>
    reviewVoice(
      map,
      (i) => (i >= 30 && i < 30 + span ? 62 : 60),
      stable,
      stable,
      boundary,
      0.25,
    ).turn(note(60, 0, 0.92), 1.4)
  mark(62, 0.26, 0.51, 180, 212)
  expect(turn(21)).toBeUndefined()
  mark(60, 0.52, 0.92, 155, 161)
  expect(turn(5)).toBeUndefined()
  expect(turn(21)).toEqual({ middle: note(62, 0.27, 0.51), returned: note(60, 0.51, 1.4) })
})

test('器乐段修正八度需要频谱支持，低声部没有再次触键时保留高声部', () => {
  const result = (level: number, high: number, repeated = false) =>
    upperLine(
      8,
      (i, detune) => {
        const frame = new Float64Array(107)
        if (i === 0) frame[repeated ? 70 : 69] = 1
        if (i === 2) {
          frame[82] = 1
          // 低声部偏离中心频率，第二轮放宽频带才听见。
          frame[70] = detune ? level : 0
        }
        if (i === 4 || i === 6) frame[76 + i / 2] = 1
        return frame
      },
      undefined,
      (i, midi) => {
        if (i !== 2) return
        const mean = midi === 82 ? high : 0.58
        return { mean, peak: mean, floor: mean, onset: 0.27 }
      },
    )![0]!.pattern
  const plain = result(0.6, 0.76)
  expect(plain[2]).toBe(82)
  const corrected = result(0.6, 0.11)
  expect(corrected[2]).toBe(70)
  expect(corrected.map(Boolean)).toEqual(plain.map(Boolean))
  expect(result(0, 0.11)[2]).toBe(82)
  expect(result(0.6, 0.11, true)[2]).toBe(82)
})
