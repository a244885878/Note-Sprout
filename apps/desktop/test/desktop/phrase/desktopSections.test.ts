import { expect, it } from 'vitest'
import { shapeSections } from '../../../electron/renderer/playback/sections'
import { nextFocus, encoded, phrasePlan } from '../../../electron/renderer/playback/performance'
import { sprout } from '../../../src/library/catalog/catalog'
import type { Harmony } from '../../../src/library/score/arrangement'
import type { DemoEvent } from '../../../src/library/score/phrasing'

const bars: Harmony[] = Array.from({ length: 12 }, (_, i) => ({
  section: '段' + i,
  chorus: i >= 4 && i < 8,
  chords: ['C', 'G'],
}))
const demo: DemoEvent[] = Array.from({ length: 48 }, (_, i) => ({
  start: i * 0.5,
  seconds: 0.35,
  velocity: 72,
  midi: 60,
}))
const plan = new Int32Array(demo.length * 4)
const song = {
  ...sprout,
  harmony: bars,
  solo: { ...sprout.solo, demo, eighth: 0.25, instrumental: false, picking: undefined },
}
it('按副歌标记和实际起音归段，不随标题切换，不改动旋律和伴奏', async () => {
  const raw = structuredClone([demo, bars])
  const shape = await phrasePlan(song, async () => plan, 'sections')
  const { gains, chorus, positions } = shape.sections!
  expect(positions).toEqual([3, 11])
  expect(chorus.slice(15, 17)).toEqual(Uint8Array.of(0, 1))
  expect(gains[22]).toBeGreaterThan(gains[4]!)
  expect(gains[15]).toBeGreaterThan(gains[12]!)
  expect(gains[31]).toBeLessThan(gains[28]!)
  expect(Math.abs(gains.reduce((sum, n) => sum + n, 0) / gains.length)).toBeLessThan(0.51)
  expect(nextFocus(shape, 3, 12)).toBe(11)
  expect(nextFocus(shape, 11, 12)).toBe(3)
  expect(shape.line).toEqual(encoded(demo))
  expect([demo, bars]).toEqual(raw)
})
it('原谱副歌已经更强时收敛，短段不过度强调', () => {
  const span = (a: Int16Array) => Math.max(...a) - Math.min(...a)
  const base = shapeSections(demo, plan, bars, 0.25)!.gains
  const loud = demo.map((n, i) => (i >= 16 && i < 32 ? { ...n, velocity: 102 } : n))
  expect(span(shapeSections(loud, plan, bars, 0.25)!.gains)).toBeLessThan(span(base) / 2)
  const short = bars.map((b, i) => ({ ...b, chorus: i === 4 }))
  expect(span(shapeSections(demo, plan, short, 0.25)!.gains)).toBeLessThan(span(base))
})
it('忽略未标记、只有副歌、没有唱段以及超出和声部分的事件', async () => {
  for (const chorus of [true, false]) {
    const harmony = bars.map((b) => ({ ...b, chorus }))
    expect(shapeSections(demo, plan, harmony, 0.25)).toBeUndefined()
    await expect(phrasePlan({ ...song, harmony }, async () => plan, 'sections')).rejects.toThrow(
      /副歌/,
    )
  }
  expect(shapeSections(demo.slice(0, 10), plan, bars, 0.25)).toBeUndefined()
  const a = [...demo, { ...demo[0]!, start: 26 }]
  expect(shapeSections(a, plan, bars, 0.25)?.gains.at(-1)).toBe(0)
})
it('长间奏的跳转会保留进入旋律前的准备时间', () => {
  const harmony = Array.from({ length: 40 }, (_, i) => ({ ...bars[0]!, chorus: i > 5 }))
  const track = [demo[0]!, { ...demo[0]!, start: 60 }]
  expect(shapeSections(track, plan, harmony, 0.25)?.positions).toEqual([53])
})

it('段落和乐句重音叠加后仍有增益上限', async () => {
  const { phrasedTouch } = await import('../../../electron/renderer/playback/performance')
  const strong = plan.slice()
  for (let j = 0; j < demo.length; j++) strong[j * 4 + 2] = j < 16 ? -145 : 135
  strong[5 * 4 + 1] = 2
  const shape = await phrasePlan(song, async () => strong, 'ensemble')
  const values = demo.map((_, i) => phrasedTouch(shape, i).gain)
  expect(Math.max(...values)).toBe(155)
  expect(Math.min(...values)).toBe(-165)
  expect(shape.sections?.chorus[18]).toBe(1)
})
