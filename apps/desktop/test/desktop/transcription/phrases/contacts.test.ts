import { expect, it } from 'vitest'
import { measure } from '../../../../electron/renderer/transcription/analysis/frames'
import { shortContacts } from '../../../../electron/renderer/transcription/phrase/rapid/contacts'
import type { Expression } from '../../../../src/library/score/expression'
import type { Phrasing } from '../../../../src/library/score/phrasing'
import { signal } from './measurement'

const notes: Phrasing = [
  [155, 245, 60, 65],
  [245, 345, 62, 68],
]
function take(level: (t: number) => number = () => 1) {
  const pcm = signal((t) => (t < 245 ? 60 : 62), [155, 245], level)
  const curves: Expression[] = notes.map(([a, b]) => {
    const values = Array.from({ length: Math.ceil((b - a) / 10) }, () => 1)
    return { step: 0.01, cents: values, levels: values, brightness: values, backingDb: -12 }
  })
  return { voice: measure(pcm), curves }
}

it('快句实测交界，相邻短音连唱、真实收声和换成弱音要分开', () => {
  for (const [gain, lo, hi] of [
    [1, 0, 1],
    [0.25, 10, 14],
    [0.001, 29, 30],
  ] as const) {
    const { voice, curves } = take((t) => (t >= 220 && t < 258 ? gain : 1))
    const next = shortContacts(voice, notes, curves).curves as Expression[]
    expect(next[0]!.pianoDipDb).toBeGreaterThanOrEqual(lo)
    expect(next[0]!.pianoDipDb).toBeLessThanOrEqual(hi)
    expect(curves[0]!.pianoDipDb).toBeUndefined()
    expect(next[1]).toBe(curves[1])
  }
  const { voice, curves } = take((t) => (t < 245 ? 1 : 0.32))
  expect((shortContacts(voice, notes, curves).curves[0] as Expression).pianoDipDb).toBeLessThan(1.2)
})

it('不能在已有测量、无稳定基频、手改音或明确休止处添加快句连奏', () => {
  const { voice, curves } = take()
  const gap: Phrasing = [notes[0]!, [292, 392, 62, 68]]
  expect(shortContacts(voice, gap, curves).curves).toBe(curves)
  const silent = take((t) => (t >= 245 ? 0.001 : 1))
  expect(shortContacts(silent.voice, notes, curves).curves).toBe(curves)
  const edited = [curves[0], undefined]
  expect(shortContacts(voice, notes, edited).curves).toBe(edited)
  curves[0]!.pianoDipDb = 4.7
  expect(shortContacts(voice, notes, curves).curves).toBe(curves)
})

it('谱内已经留出的短停顿不再计算一遍，仍保留空隙两侧真实的收声', () => {
  const pair: Phrasing = [
    [155, 245, 60, 65],
    [260, 360, 62, 68],
  ]
  function dip(fade: number) {
    const { voice, curves } = take((t) =>
      t >= 245 && t < 260 ? 0 : t >= 220 && t < 285 ? fade : 1,
    )
    return (shortContacts(voice, pair, curves).curves[0] as Expression).pianoDipDb!
  }
  expect(dip(1)).toBeLessThan(1.5)
  expect(dip(0.25)).toBeGreaterThan(10)
  expect(dip(0.25)).toBeLessThan(14)
})
