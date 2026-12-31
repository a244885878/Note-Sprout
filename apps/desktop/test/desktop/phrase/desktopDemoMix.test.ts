import { afterEach, expect, it, vi } from 'vitest'
import type { Command, Studio } from '../../../electron/host/bridge'
import { createNative, selectSample } from '../../../electron/renderer/playback/audio'
import {
  backingLevel,
  leadTarget,
  phraseTarget,
  prepareMix,
} from '../../../electron/renderer/playback/demoMix'
import { demoTrack, type DemoEvent } from '../../../src/library/score/phrasing'
import { timbres, type Tone } from '../../../src/piano/tones/timbres'

const track = demoTrack([[0, 360, 60, 63]])
const note = track[0]!
function signal() {
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  for (let i = 0; i < 11025; i++) {
    pcm.setInt16(i * 4, 4096, true)
    pcm.setInt16(i * 4 + 2, -4096, true)
  }
  return pcm
}

afterEach(() => vi.unstubAllGlobals())

it('双声道反相仍能测量起音附近的伴奏，静音和不含 PCM 的曲谱有界', () => {
  const pcm = signal()
  expect(backingLevel(note, pcm)).toBeCloseTo(20 * Math.log10(0.125))
  expect(backingLevel({ ...note, start: 0.9 }, pcm)).toBe(-100)
  expect(backingLevel({ ...note, start: 1.2 }, pcm)).toBe(backingLevel(note))
  expect(leadTarget(-100, 60)).toBeGreaterThan(0)
  expect(leadTarget(-25, 60)).toBeLessThan(leadTarget(-15, 60))
  expect(leadTarget(-15, 40)).toBeLessThan(leadTarget(-15, 75))
  expect(leadTarget(0, 127)).toBe(0.18)
})

it('乐队示范换音色时保持力度和分区，手弹、下一次独奏与跟练不沿用补偿', () => {
  vi.stubGlobal('AudioContext', class {})
  const queue: Command[] = []
  const api = { time: () => 0, load() {}, send: (c: Command) => queue.push(c) } as unknown as Studio
  const audio = createNative(api, 'piano')
  const player = { paused: true, pause() {} } as HTMLAudioElement
  const pcm = signal()
  const target = leadTarget(backingLevel(note, pcm), note.velocity)
  audio.beginTake()
  const band = audio.nativeBand(player, 0.25, pcm, true)
  band.schedule(0, 0, 0.25)
  expect(queue.at(-1)).toMatchObject({ type: 'backing', vocalDemo: true })
  const release = audio.playDemo(track, 0, 1, 0.05, 0.5)
  for (const tone of Object.keys(timbres) as Tone[]) {
    audio.changeTone(tone)
    expect(queue.at(-1)).toMatchObject({
      type: 'strike',
      note: {
        ...selectSample(tone, note.midi, note.velocity),
        leadRms: expect.closeTo(target, 6),
        offset: 0.05,
      },
    })
  }
  release()
  queue.length = 0
  audio.playKey(62)
  audio.beginTake()
  audio.playDemo(track, 0, 0)
  audio.nativeBand(player, 0.25, pcm).schedule(0, 0, 0.25)
  expect(queue.at(-1)).toMatchObject({ type: 'backing', vocalDemo: false })
  const strikes = queue.filter((c) => c.type === 'strike')
  expect(strikes).toHaveLength(2)
  for (const c of strikes) expect(c.note.leadRms).toBeUndefined()
})

function quietRun() {
  return Array.from({ length: 5 }, (_, i): DemoEvent => ({
    start: 0.2 * i,
    seconds: 0.2,
    velocity: i === 2 ? 44 : 57,
    midi: 60,
    expression: {
      backingDb: -20,
      pianoDipDb: 0,
      step: 0.01,
      brightness: Array(20).fill(35),
      levels: Array(20).fill(1),
      cents: Array(20).fill(0),
    },
  }))
}

function mixProbe() {
  vi.stubGlobal('AudioContext', class {})
  const queue: Command[] = []
  const api = { time: () => 0, load() {}, send: (c: Command) => queue.push(c) } as unknown as Studio
  const engine = createNative(api, 'piano')
  const pcm = signal()
  const player = { paused: true, pause() {} } as HTMLAudioElement
  function band(loudFor: number, start = 0.4, high = 14800) {
    for (let i = 0; i < 22050; i++) {
      const value = i >= start * 22050 && i < (start + loudFor) * 22050 ? high : 4800
      pcm.setInt16(i * 4, value, true)
      pcm.setInt16(i * 4 + 2, -value, true)
    }
    engine.beginTake()
    engine.nativeBand(player, 0.25, pcm, true)
  }
  function strike(run: DemoEvent[], index: number, offset = 0, speed = 1) {
    engine.playDemo(run, index, 0, offset, speed)
    const c = queue.at(-1)!
    if (c.type !== 'strike') throw new Error('缺少乐队示范起音')
    return c.note
  }
  function boosts(run: DemoEvent[]) {
    const prepared = engine.prepareDemo(run, 1)
    return prepared.map((n, i) => {
      const actual = strike(prepared, i).leadRms!
      const reference = phraseTarget(prepared, i, backingLevel(n, pcm), pcm)
      return reference ? 20 * Math.log10(actual / reference) : 0
    })
  }
  return { engine, band, boosts, strike }
}

it('乐队连续压住弱音时小幅提起相邻连唱，保留轻重、采样分区和续播位置', () => {
  const { engine, band, boosts, strike } = mixProbe()
  const run = quietRun()
  const original = structuredClone(run)
  band(0.2)
  const lift = boosts(run)
  expect(lift[2]).toBeGreaterThan(1)
  expect(lift[2]).toBeLessThanOrEqual(2.5)
  for (const i of [1, 3]) {
    expect(lift[i]).toBeGreaterThan(lift[2]! - 0.5)
    expect(lift[i]).toBeLessThan(lift[2]!)
  }
  const prepared = engine.prepareDemo(run, 1)
  const weak = strike(prepared, 2)
  expect(weak).toMatchObject({ tone: 'gentle', touch: 44, duration: 0.2 })
  expect(weak.leadRms).toBeLessThan(strike(prepared, 1).leadRms!)
  expect(strike(prepared, 2, 0.08, 0.5).leadRms).toBe(weak.leadRms)
  engine.changeTone('violin')
  expect(strike(prepared, 2).leadRms).toBe(weak.leadRms)
  expect(run).toEqual(original)
})

it('伴奏短促鼓点不抬高整句，补偿不跨休止、改谱空白或下一次播放', () => {
  const { band, boosts } = mixProbe()
  const run = quietRun()
  band(0.2)
  run[1]!.seconds = 0.12
  run[3]!.expression = undefined
  const lift = boosts(run)
  expect(lift[2]).toBeGreaterThan(1)
  expect(lift[1]).toBe(0)
  expect(lift[4]).toBe(0)
  band(0.035)
  expect(boosts(quietRun())).toEqual([0, 0, 0, 0, 0])
  // 鼓点刚好跨过中点，仍然只有一次很短的冲击。
  band(0.026, 0.487, 30000)
  expect(boosts(quietRun())).toEqual([0, 0, 0, 0, 0])
  band(0)
  expect(boosts(run)).toEqual([0, 0, 0, 0, 0])
})

it('累计功率与直接测量一致，强伴奏补偿有上限且不跨换气位置', () => {
  const run = quietRun()
  run[1]!.expression!.pianoDipDb = 8
  const bytes = new ArrayBuffer(6 * 22050 * 4 + 1)
  const long = new DataView(bytes, 1)
  const short = new DataView(bytes, 1, 22050 * 4)
  for (let i = 8820; i < 13230; i++) {
    long.setInt16(4 * i, 27000 + (i % 3200), true)
    long.setInt16(4 * i + 2, -24000, true)
  }
  const indexed = prepareMix(run, short)!.boost
  const direct = prepareMix(run, long)!.boost
  expect(indexed).toEqual(direct)
  expect(indexed[2]).toBe(2.25)
  expect(indexed[1]).toBe(0)
  expect(indexed[3]).toBeGreaterThan(0)
  expect(prepareMix(run)).toBeUndefined()
  run[2]!.expression!.step = 0.04
  expect(prepareMix(run, short)).toBeUndefined()
})

it('长音后段的安静不会掩盖字头连续遇到的强伴奏', () => {
  const { band, boosts } = mixProbe()
  const run = quietRun().slice(0, 3)
  run[2]!.seconds = 0.6
  band(0.12)
  expect(boosts(run)[2]).toBeGreaterThan(0.5)
  band(0.026, 0.447, 30000)
  expect(boosts(run)[2]).toBe(0)
})

it('持续强伴奏给自然衰减的长音留出余量，临界处不突然拉高整句', () => {
  const { band, boosts } = mixProbe()
  const run = quietRun().slice(0, 3)
  band(0.2, 0.4, 11800)
  const short = boosts(run)[2]!
  const held = run[2]!
  held.seconds = 0.6
  held.expression!.levels = Array(60).fill(1)
  held.expression!.brightness = Array(60).fill(35)
  held.expression!.cents = Array(60).fill(0)
  band(0.6, 0.4, 11800)
  const long = boosts(run)[2]!
  expect(short).toBeGreaterThan(0)
  expect(long - short).toBeGreaterThan(0.9)
  expect(long).toBeLessThanOrEqual(2.251)
  band(0.6, 0.4, 9450)
  expect(boosts(run)[2]!).toBeLessThan(0.2)
  band(0.026, 0.48, 30000)
  expect(boosts(run)[2]).toBe(0)
})
