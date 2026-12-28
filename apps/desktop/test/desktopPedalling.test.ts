import { afterEach, expect, it } from 'vitest'
import type { Studio, Command } from '../electron/host/bridge'
import { isPreview } from '../electron/host/previewRequest'
import { createNative } from '../electron/renderer/audio'
import {
  activateShape,
  encoded,
  interpret,
  nextFocus,
  phrasePlan,
  selectedShape,
} from '../electron/renderer/performance'
import { pedalling, playedTail } from '../electron/renderer/pedalling'
import { plan } from '../electron/renderer/compare/plan'
import { sprout } from '../src/library/catalog'
import type { Harmony } from '../src/library/arrangement'
import { demoTrack } from '../src/library/phrasing'

const harmony: Harmony[] = [{ section: 'A', chorus: false, chords: ['C', 'G'] }]
const track = demoTrack([
  [0, 360, 60, 77],
  [400, 800, 64, 70],
  [820, 990, 67, 70],
  [1000, 1300, 71, 73],
])
const notes = Int32Array.of(0, 1, 50, 18, 0, 0, 0, 0, 0, 0, -20, 0, 1, 0, 0, 0)
const song = {
  ...sprout,
  harmony,
  solo: { ...sprout.solo, eighth: 0.25, demo: track, instrumental: false, picking: undefined },
}
const scheme = () => phrasePlan(song, async () => notes, 'phrasePedal')
afterEach(() => activateShape())
it('按换和弦边界预留十二毫秒，经过音和句尾不踩踏板', () => {
  const result = pedalling(track, notes, harmony, 0.25)
  expect(result[0]).toBeGreaterThan(0.3)
  expect(result[1]).toBeCloseTo(0.188, 2)
  expect(result[2]).toBe(0)
  expect(result[3]).toBe(0)
  const passing = notes.slice()
  passing[1] = 2
  expect(pedalling(track, passing, harmony, 0.25)[0]).toBe(0)
  expect(pedalling(track, notes, undefined, 0.25).some(Boolean)).toBe(false)
})
it('同键、邻音、非和弦音及明确气口前不用踏板填空', () => {
  for (const midi of [60, 62, 63, 66]) {
    const next = track.map((note, i) => (i === 1 ? { ...note, midi } : note))
    expect(pedalling(next, notes, harmony, 0.25)[0]).toBe(0)
  }
  const pause = track.map((note, i) => (i ? { ...note, start: note.start + 0.2 } : note))
  expect(pedalling(pause, notes, harmony, 0.25)[0]).toBe(0)
})
it('只允许带内置原生钢琴的短片段设置有效余响，禁止手工样本和异常值', async () => {
  const shape = await scheme()
  const part = plan(song, 0, 2)
  const rendered = interpret(shape, part.events, part.indexes)
  const basic = { frames: part.frames, notes: rendered, piano: 'original' }
  expect(isPreview(basic)).toBe(true)
  expect(isPreview({ ...basic, piano: 'pedal50' })).toBe(false)
  for (const tail of [-1, 0.1, 1.3, NaN, Infinity])
    expect(isPreview({ ...basic, notes: [{ ...rendered[0], tail }] })).toBe(false)
  expect(
    rendered.map((n) => {
      const copy = { ...n }
      delete copy.tail
      return copy
    }),
  ).toEqual(part.events)
})
it('试用只对选中的和声版本生效，变速同步修正余响', async () => {
  const shape = await scheme()
  activateShape(shape)
  expect(selectedShape(track)).toBe(shape)
  expect(selectedShape(structuredClone(track))).toBeUndefined()
  const queue: Command[] = []
  const audio = createNative(
    { time: () => 0, send: (e: Command) => queue.push(e) } as unknown as Studio,
    'piano',
  )
  const release = audio.playDemo(track, 0, 0, 0, 0.5)
  release.retime!(1, 0.1, 1.25)
  const tail = shape.tails![0]!
  expect(queue[0]).toMatchObject({ type: 'strike', note: { tail: tail * 2 } })
  expect(queue[1]).toMatchObject({ type: 'retime', tail: tail / 1.25 })
  expect(playedTail(0.11, 1.25)).toBe(0.11)
  expect(playedTail(undefined, 1)).toBeUndefined()
})
it('跳转时留出前奏，过滤同秒位置并从曲末绕回', () => {
  const shifted = track.map((note, i) => ({ ...note, start: [1, 1, 8, 19][i]! }))
  const shape = {
    line: encoded(shifted),
    mode: 'phrasePedal' as const,
    plan: notes,
    tails: Float64Array.of(0.2, 0.3, 0.25, 0.21),
  }
  expect(nextFocus(shape, 0, 12)).toBe(6)
  expect(nextFocus(shape, 6, 12)).toBe(12)
  expect(nextFocus(shape, 12, 12)).toBe(0)
  expect(nextFocus(shape, 0, 0)).toBeUndefined()
})
