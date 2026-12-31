import { expect, test } from 'vitest'
import { articulate } from '../../../src/transcribe/vocal/articulation'
import { pickingPattern } from '../../../src/transcribe/instrument/picking'
import { arrange } from '../../../src/library/score/arrangement'
import { pack, unpack } from '../../../../../tools/converter/src/score'

test('同音再咬字根据响度与置信度分开，连续颤音不拆键', () => {
  const pitch = Float32Array.from({ length: 100 }, (_, i) => 60 + 0.4 * Math.sin(i * 0.3))
  const levels = new Float32Array(100).fill(0.15)
  const detected = Float32Array.from({ length: 126 }, (_, i) => (i % 2 ? 0.9 : 60))
  const note = { midi: 60, start: 0, end: 1 }
  expect(articulate([note], pitch, levels, detected)).toEqual([note])
  levels[50] = 0.01
  levels[49] = 0.06
  levels[51] = 0.06
  detected[65] = 0.05
  expect(articulate([note], pitch, levels, detected)).toEqual([
    { ...note, end: 0.5 },
    { ...note, start: 0.5 },
  ])
})

test('叠唱按整句比较八度，真实低音保持在原区', () => {
  const voice = () => [
    { midi: 60, start: 0, end: 2 },
    { midi: 45, start: 2, end: 2.5 },
    { midi: 47, start: 2.5, end: 3 },
  ]
  const pitch = () => new Float32Array(300).fill(60).fill(45, 200, 250).fill(47, 250)
  const levels = new Float32Array(300).fill(0.1)
  const model = (layered: boolean) =>
    Float32Array.from({ length: 376 }, (_, i) => {
      if (i % 2) return 0.9
      if (i < 250) return 60
      return (i < 314 ? 45 : 47) + (layered && i % 8 ? 12 : 0)
    })
  expect(articulate(voice(), pitch(), levels, model(false))).toEqual(voice())
  expect(articulate(voice(), pitch(), levels, model(true)).map((n) => n.midi)).toEqual([60, 57, 59])
})

test('伴奏的弱起保留为休止，和弦换位减少跨区跳进，手工转谱往返保留拨弦', () => {
  const bass = Float32Array.from({ length: 8000 * 8 }, (_, i) => (i % 16000 < 2000 ? 0 : 0.18))
  const patterns = pickingPattern(bass, bass, 0.25, 4)!
  expect(patterns.offset).toBe(1)
  const bars = ['A', 'E', 'F#m', 'D'].map((symbol, i) => ({
    symbol,
    pattern: 'loop',
    strum: patterns.lines[i]!.strum,
    beatOffset: patterns.offset,
    pitches: [60, null, null, null, null, null, null, null],
    strengths: [70],
  }))
  const sheet = { title: '合奏', author: '练习', bpm: 120, sections: [{ name: '主段', bars }] }
  const song = arrange(sheet)
  const keys = song.vocal.notes.filter((n) => !n.rest)
  expect(keys.map((n) => n.start)).toEqual([1, 3, 5, 9, 11, 13, 17, 19, 21, 25, 27, 29])
  expect(keys.filter((n) => n.offset === 1).map((n) => n.key.midi)).toEqual([57, 52, 54, 50])
  expect(keys.slice(1).every((n, i) => Math.abs(n.key.midi - keys[i]!.key.midi) <= 7)).toBe(true)
  expect(arrange(pack(unpack(song))).vocal.notes).toEqual(song.vocal.notes)
  bars[0]!.beatOffset = 4
  expect(() => arrange(sheet)).toThrow('起拍')
})

test('连续重唱换气后保持同一声部，后续单独出现的低音不移调', () => {
  const notes = [
    { midi: 60, start: 0, end: 5 },
    ...[5, 7, 9].flatMap((start) => [
      { midi: 45, start, end: start + 0.5 },
      { midi: 47, start: start + 0.5, end: start + 1 },
    ]),
  ]
  const model = Float32Array.from({ length: 1250 }, (_, i) => {
    if (i % 2) return 0.9
    const t = i * 0.008
    if (t < 5) return 60
    const upper = t < 6 ? i % 8 !== 0 : t >= 7 && t < 8 && i % 10 < 4
    return (t % 1 < 0.5 ? 45 : 47) + (upper ? 12 : 0)
  })
  const pitch = Float32Array.from({ length: 1000 }, (_, i) =>
    i < 500 ? 60 : i % 100 < 50 ? 45 : 47,
  )
  const result = articulate(notes, pitch, new Float32Array(1000).fill(0.1), model)
  expect(result.map((n) => n.midi)).toEqual([60, 57, 59, 57, 59, 45, 47])
})

test('混唱的低八度只有一个字时也能跨过换气保持主声部，独唱低音不跟随', () => {
  const voice = [
    { midi: 60, start: 0, end: 3 },
    { midi: 45, start: 3, end: 3.5 },
    { midi: 47, start: 3.5, end: 4 },
    { midi: 57, start: 4.1, end: 4.4 },
    { midi: 45, start: 4.4, end: 4.7 },
    { midi: 47, start: 5.5, end: 6.2 },
    { midi: 45, start: 7, end: 7.4 },
  ]
  const pitch = new Float32Array(740)
  for (const n of voice) pitch.fill(n.midi, Math.round(n.start * 100), Math.round(n.end * 100))
  const model = Float32Array.from({ length: 926 }, (_, i) => {
    if (i % 2) return 0.8
    const t = i * 0.008
    const key = pitch[Math.floor(t * 100)] ?? 0
    if (key > 50 || !key || t >= 7) return key
    return key + ((t < 4 ? i % 8 !== 0 : i % 10 < 4) ? 12 : 0)
  })
  const result = articulate(voice, pitch, new Float32Array(740).fill(0.15), model)
  expect(result.map((n) => n.midi)).toEqual([60, 57, 59, 57, 57, 59, 45])
  expect(pitch[452]).toBe(57)
  expect(pitch[710]).toBe(45)
})
