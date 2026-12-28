import { afterEach, expect, it } from 'vitest'
import type { Command, Studio, Strike } from '../electron/host/bridge'
import { createNative } from '../electron/renderer/audio'
import {
  activateShape,
  encoded,
  interpret,
  phrasePlan,
  phraseSummary,
  selectedShape,
  shapedVelocity,
} from '../electron/renderer/performance'
import { plan } from '../electron/renderer/compare/plan'
import { sprout } from '../src/library/catalog'
import { demoTrack } from '../src/library/phrasing'

const track = demoTrack([
  [0, 480, 60, 56],
  [500, 660, 62, 55],
  [690, 1320, 64, 77],
  [1400, 1700, 63, 65],
])
const song = {
  ...sprout,
  solo: { ...sprout.solo, eighth: 0.25, demo: track, instrumental: false, picking: undefined },
}
const shape = {
  line: encoded(track),
  plan: Int32Array.of(0, 0, 14, 0, 0, 2, -82, 0, 0, 1, 110, 0, 0, 0, -42, 0),
}
afterEach(() => activateShape())
it('用原速毫秒和每拍微秒送入原生层，拒绝残缺结果和无逐音示范的谱', async () => {
  const result = await phrasePlan(song, async (beat, line) => {
    expect(beat).toBe(500000)
    expect(line).toEqual(
      Int32Array.of(0, 480, 60, 56, 500, 660, 62, 55, 690, 1320, 64, 77, 1400, 1700, 63, 65),
    )
    return shape.plan
  })
  expect(result).toEqual(shape)
  await expect(phrasePlan(song, async () => new Int32Array(2))).rejects.toThrow(/无法计算/)
  await expect(
    phrasePlan({ ...song, solo: { ...song.solo, demo: undefined } }, async () => null),
  ).rejects.toThrow(/逐音示范/)
})
it('从不同时间进入同一句，力度保持一致，键位、采样及起止不变', () => {
  const a = plan(song, 0, 2),
    b = plan(song, 1, 1)
  const original = structuredClone(a.events)
  const x = interpret(shape, a.events, a.indexes)
  const y = interpret(shape, b.events, b.indexes)
  expect(y.map((n) => n.velocity)).toEqual(x.map((n) => n.velocity))
  a.events.forEach((event, i) => expect({ ...x[i], velocity: event.velocity }).toEqual(event))
  expect(a.events).toEqual(original)
  expect(x[2]!.velocity).toBeGreaterThan(a.events[2]!.velocity)
  expect(x[1]!.velocity).toBeLessThan(a.events[1]!.velocity)
  expect(shapedVelocity(127, 100)).toBe(127)
  expect(phraseSummary(shape, [0, 1, 2, 3])).toMatch(/1 句.*1 个重音.*1 个轻音/)
  expect(() => interpret(shape, a.events, [1, 2, 3, 0])).toThrow(/不一致/)
})
it('同长度修订和移调不会套用旧乐句，恢复后清空', () => {
  activateShape(shape)
  expect(selectedShape(track)).toBe(shape)
  expect(selectedShape(structuredClone(track))).toBe(shape)
  expect(selectedShape(track.map((e) => ({ ...e, midi: e.midi + 1 })))).toBeUndefined()
  expect(selectedShape(track.map((e) => ({ ...e, velocity: e.velocity - 1 })))).toBeUndefined()
  expect(selectedShape(track.slice(1))).toBeUndefined()
  activateShape()
  expect(selectedShape(track)).toBeUndefined()
})
it('乐句试用只作用于钢琴示范，保留手弹、其他乐器和实际变速语义', () => {
  const strikes: Strike[] = []
  const api = {
    time: () => 0,
    send: (e: Command) => {
      if (e.type === 'strike') strikes.push(e.note)
    },
  } as unknown as Studio
  const audio = createNative(api, 'piano')
  const run = () => {
    audio.playDemo(track, 2, 0, 0.1, 1.25)
    audio.playKey(64, 77)
    audio.play(64, 0, 0.6, 77)
    audio.changeTone('epiano')
    audio.playDemo(track, 2, 0, 0.1, 1.25)
    audio.changeTone('piano')
    return strikes.splice(0).map((note) => ({ ...note, id: 0 }))
  }
  const before = run()
  activateShape(shape)
  const actual = run()
  expect(actual.slice(1)).toEqual(before.slice(1))
  expect(actual[0]).toEqual({ ...before[0], velocity: shapedVelocity(before[0]!.velocity, 110) })
  expect(actual[0]!.duration).toBeCloseTo((0.63 - 0.1) / 1.25)
  activateShape()
  expect(run()).toEqual(before)
})
