import { afterEach, expect, it, vi } from 'vitest'
import { createNative } from '../electron/renderer/audio'
import { activateShape, encoded } from '../electron/renderer/performance'
import type { Command, Studio, Strike } from '../electron/host/bridge'
import type { DemoEvent } from '../src/library/phrasing'

const player = { paused: true, pause() {} } as HTMLAudioElement
function note(start: number, midi = 60, seconds = 0.2, dip = 0): DemoEvent {
  return {
    start,
    midi,
    seconds,
    velocity: 65,
    expression: {
      step: 0.01,
      levels: Array(Math.ceil(seconds * 100)).fill(1),
      cents: Array(Math.ceil(seconds * 100)).fill(0),
      backingDb: -21,
      pianoDipDb: dip,
    },
  }
}

function setup(pcm?: DataView) {
  vi.stubGlobal('AudioContext', class {})
  const commands: Command[] = []
  const notes: Strike[] = []
  const engine = createNative(
    {
      time: () => 0,
      load() {},
      send: (c: Command) => {
        commands.push(c)
        if (c.type === 'strike') notes.push(c.note)
      },
    } as unknown as Studio,
    'piano',
  )
  engine.beginTake()
  engine.nativeBand(player, 0.25, pcm, true)
  return { engine, commands, notes }
}

afterEach(() => {
  vi.unstubAllGlobals()
  activateShape()
})

it('按谱面相邻关系区分连奏、同键重奏和换气，保留落键与原有力度档', () => {
  const { engine, notes } = setup()
  const play = (next: DemoEvent, dip = 0) => {
    engine.playDemo([note(0, 60, 0.2, dip), next], 0, 0)
    return notes.at(-1)!
  }
  const linked = play(note(0.2, 62))
  const repeated = play(note(0.2))
  const breath = play(note(0.2, 62), 10)
  const rest = play(note(0.48, 62))
  for (const n of [linked, repeated, breath, rest]) {
    expect(n).toMatchObject({ at: 0, midi: 60, touch: 65, tone: 'normal', duration: 0.2 })
    expect(n.contour).toBeDefined()
    expect(n.velocity).toBe(linked.velocity)
  }
  expect(repeated.contour!.after).toBeLessThan(linked.contour!.after)
  expect(breath.contour!.before).toBeGreaterThan(linked.contour!.before)
  expect(rest.contour!.before).toBe(0)
  const track = [note(0), note(0.2, 62)]
  engine.playDemo(track, 1, 0.2)
  expect(notes.at(-1)!.contour!.softness).toBeGreaterThan(0)
  engine.playDemo([note(0, 60, 0.2, 10), note(0.2, 62)], 1, 0.2)
  expect(notes.at(-1)!.contour!.softness).toBe(0)
})

it('只在长音后半程增加被掩盖的琴身，立体声反相不抵消，定位变速不重新落键', () => {
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  const { engine, notes, commands } = setup(pcm)
  const track = [note(0, 60, 0.92)]
  engine.playDemo(track, 0, 0)
  for (let i = 7000; i < 22050; ++i) {
    pcm.setInt16(i * 4, 6400, true)
    pcm.setInt16(i * 4 + 2, -6400, true)
  }
  engine.playDemo(track, 0, 0)
  const resumed = engine.playDemo(track, 0, 0, 0.3, 0.5)
  expect(notes[1]!.contour!.support).toBeGreaterThan(0)
  expect(notes[0]!.contour!.support).toBe(0)
  expect(notes[0]!.leadRms).toBe(notes[1]!.leadRms)
  expect(notes[1]!.contour).toEqual(notes[2]!.contour)
  // 以半速播放到谱面 300 ms 时，琴弦已实际振动 600 ms。
  expect(notes[2]!.offset).toBeCloseTo(0.3 / 0.5)
  expect(notes[2]!.offset + notes[2]!.duration).toBeCloseTo(0.92 / 0.5)
  resumed.retime!(0.2, 0.4, 1.5)
  expect(commands.at(-1)).toMatchObject({
    type: 'retime',
    end: expect.closeTo(0.2 + 0.52 / 1.5, 6),
  })
  expect(notes).toHaveLength(3)
  // 下一键附近的伴奏也确认持续增强，才允许把一部分补偿平滑到整颗音符。
  engine.playDemo([...track, note(0.92, 62)], 0, 0)
  const change = 20 * Math.log10(notes[3]!.leadRms! / notes[1]!.leadRms!)
  expect(change).toBeGreaterThan(1)
  expect(change).toBeLessThanOrEqual(4.501)
  expect(notes[3]!.touch).toBe(notes[1]!.touch)
  expect(notes[3]!.tone).toBe(notes[1]!.tone)
})

it('快速连奏平分伴奏台阶，换气后的强音不削平，轻重顺序不变', () => {
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  for (let i = 5400; i < 22050; ++i) pcm.setInt16(i * 4, 16000, true)
  const { engine, notes } = setup(pcm)
  const both = (dip: number) => {
    const track = [note(0, 60, 0.24, dip), note(0.24, 62)]
    for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start)
    return 20 * Math.log10(notes.at(-1)!.leadRms! / notes.at(-2)!.leadRms!)
  }
  const connected = both(0)
  const separated = both(9)
  expect(connected).toBeGreaterThan(0)
  expect(connected).toBeLessThan(separated - 1.5)
})

it('按切换后的音色重新预排，保留手弹、无表情音符、独奏和显式乐句对照', () => {
  const { engine, notes } = setup()
  const track = [note(0), note(0.2, 62)]
  engine.playDemo(track, 0, 1)
  expect(notes[0]!.contour).toBeDefined()
  engine.changeTone('box')
  expect(notes.at(-1)!.contour).toBeUndefined()
  engine.changeTone('piano')
  expect(notes.at(-1)!.contour).toEqual(notes[0]!.contour)
  notes.length = 0
  engine.playKey(60)
  engine.playDemo([{ ...note(0), expression: undefined }], 0, 0)
  activateShape({ mode: 'dynamics', line: encoded(track), plan: new Int32Array(8) })
  engine.playDemo(track, 0, 0)
  activateShape()
  engine.beginTake()
  engine.playDemo(track, 0, 0)
  expect(notes).toHaveLength(4)
  for (const n of notes) expect(n.contour).toBeUndefined()
})

it('弓弦与管乐连句时从稳定段接入，重起和换气处保留真实起音', () => {
  const { engine, notes } = setup()
  const pair = (gap: number, dip: number) => {
    const track = [note(0, 60, 0.22, dip), note(0.22 + gap, 62, 0.19)]
    for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start)
    return notes.slice(-2)
  }
  for (const tone of [
    'violin',
    'cello',
    'erhu',
    'flute',
    'dizi',
    'saxophone',
    'clarinet',
    'trumpet',
    'trombone',
    'horn',
    'organ',
  ] as const) {
    engine.changeTone(tone)
    const [left, right] = pair(0, 0)
    expect(left!.line!.entry).toBe(0)
    expect(left!.line!.after).toBeLessThan(0.05)
    expect(right!.line!.entry).toBeGreaterThan(0.06)
    expect(right!.line!.attack).toBeLessThanOrEqual(left!.line!.after)
    expect(right!.contour).toBeUndefined()
    expect(right).toMatchObject({ at: 0.22, duration: 0.19, offset: 0, midi: 62, tone })
    expect(pair(0, 10)[1]!.line!.entry).toBe(0)
    expect(pair(0.18, 0)[1]!.line!.entry).toBe(0)
  }
})

it('使用原有强弱曲线塑造持续音，不添加新事件、不移动原谱，极短音和变速仍有界', () => {
  const { engine, notes } = setup()
  engine.changeTone('violin')
  const long = note(0, 60, 0.8)
  long.expression!.levels.fill(0.2, 52)
  const track = [long, note(0.8, 62, 0.03), note(0.83, 63, 0.09)]
  const snapshot = structuredClone(track)
  for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start / 1.5, 0, 1.5)
  expect(notes).toHaveLength(3)
  expect(track).toEqual(snapshot)
  expect(notes[0]!.line!.endDb).toBeLessThan(-1)
  expect(notes[1]!.line!.attack).toBeLessThanOrEqual(0.012)
  engine.playDemo(track, 0, 0, 0.46, 1.5)
  expect(notes.at(-1)!.offset).toBeCloseTo(0.46 / 1.5)
  expect(notes.at(-1)!.duration + notes.at(-1)!.offset).toBeCloseTo(0.8 / 1.5)
  engine.beginTake()
  engine.playDemo(track, 1, 0)
  expect(notes.at(-1)!.line).toBeUndefined()
})
