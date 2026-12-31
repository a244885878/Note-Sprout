import { afterEach, expect, it, vi } from 'vitest'
import { createNative } from '../../../electron/renderer/playback/audio'
import { activateShape, encoded } from '../../../electron/renderer/playback/performance'
import type { Command, Studio, Strike } from '../../../electron/host/bridge'
import type { Tone } from '../../../src/piano/tones/timbres'
import type { DemoEvent } from '../../../src/library/score/phrasing'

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
  expect(notes.at(-1)!.line).toBeUndefined()
  expect(notes.at(-1)!.contour).not.toEqual(notes[0]!.contour)
  engine.changeTone('violin')
  expect(notes.at(-1)!.contour).toBeUndefined()
  expect(notes.at(-1)!.line).toBeDefined()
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

it('拨弦、敲击和电钢保留不同起音，换音色及预排时沿用同一颗音的位置', () => {
  const { engine, notes } = setup()
  const track = [note(0), note(0.2, 62, 0.5), note(0.7, 62)]
  engine.playDemo(track, 1, 1, 0.18, 0.5)
  const piano = notes.at(-1)!
  for (const tone of [
    'acoustic',
    'box',
    'guzheng',
    'electric',
    'bass',
    'harp',
    'marimba',
    'vibraphone',
    'epiano',
  ] as const) {
    engine.changeTone(tone)
    const next = notes.at(-1)!
    expect(next.tone).toBe(tone)
    expect(next.line).toBeUndefined()
    expect(next.contour).toBeDefined()
    expect(next.offset).toBe(piano.offset)
    expect(next.duration).toBe(piano.duration)
    expect(next.contour!.softness).toBeLessThanOrEqual(piano.contour!.softness)
    expect(next.contour!.after).toBeLessThan(0.11)
  }
  engine.beginTake()
  engine.playDemo(track, 1, 0)
  expect(notes.at(-1)!.contour).toBeUndefined()
})

it('没有下一键的长尾只在后半段伴奏持续增强时提高主奏，单次鼓点不触发', () => {
  const pcm = new DataView(new ArrayBuffer(22050 * 4 * 2))
  const { engine, notes } = setup(pcm)
  const track = [note(0, 60, 1.6)]
  const fill = (from: number, to: number) => {
    for (let j = from; j < to; j++) pcm.setInt16(j * 4, 12800, true)
  }
  engine.playDemo(track, 0, 0)
  fill(7300, 8200)
  engine.playDemo(track, 0, 0)
  expect(notes[1]!.leadRms).toBe(notes[0]!.leadRms)
  fill(8200, 34000)
  engine.playDemo(track, 0, 0)
  expect(notes[2]!.leadRms).toBeGreaterThan(notes[0]!.leadRms!)
  expect(notes[2]!.leadRms).toBeLessThan(1.7 * notes[0]!.leadRms!)
})

it('钢琴紧邻半音先收住余响，保留短间隔与非钢琴音色原有的衔接', () => {
  const { engine, notes } = setup()
  const release = (next: number, gap = 0) => {
    engine.playDemo([note(0), note(0.2 + gap, next)], 0, 1)
    return notes.at(-1)!.contour!.after
  }
  const step = release(62)
  const close = release(59)
  expect(close).toBeLessThan(0.045)
  expect(close).toBeLessThan(step)
  expect(release(61)).toBeCloseTo(close)
  expect(release(61, 0.019)).toBeGreaterThan(close)
  engine.changeTone('epiano')
  expect(notes.at(-1)!.contour!.after).toBeCloseTo(release(62, 0.019))
  expect(release(61)).toBeCloseTo(step)
})

it('半音衔接保留新键的轻触，在乐队骤弱时避免重复压低，长音正常收尾', () => {
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  const { engine, notes } = setup(pcm)
  const play = (key: number, duration = 0.3) => {
    const track = [note(0, 60, duration), note(duration, key)]
    for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start)
    return notes.slice(-2)
  }
  const plain = play(59)
  for (let i = 0; i < 4800; ++i) pcm.setInt16(i * 4, 16000, true)
  const quiet = play(59)
  expect(quiet[1]!.contour!.softness).toBeGreaterThan(0)
  expect(quiet[1]!.contour!.softness).toBeLessThan(plain[1]!.contour!.softness)
  expect(quiet[1]!.touch).toBe(plain[1]!.touch)
  const step = play(62)
  expect(step[1]!.contour!.softness).toBe(plain[1]!.contour!.softness)
  expect(quiet[0]!.contour!.before).toBeLessThan(step[0]!.contour!.before)
  expect(play(59, 0.9)[0]!.contour).toEqual(play(62, 0.9)[0]!.contour)
})

it('相邻音为八音盒和颤音琴留出音头，同音、换气与句尾仍保留余响', () => {
  const { engine, notes } = setup()
  for (const tone of ['box', 'vibraphone'] as const) {
    engine.changeTone(tone)
    const play = (key: number, gap = 0, speed = 1) => {
      const track = [note(0), note(0.2 + gap, key)]
      for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start / speed, 0, speed)
      return notes.slice(-2).map((n) => n.contour!)
    }
    const [linked, last] = play(62)
    expect(linked!.after).toBeLessThanOrEqual(0.05)
    expect(linked!.before).toBeLessThan(0.003)
    expect(last!.after).toBe(0.11)
    expect(play(60)[0]!.after).toBeGreaterThan(linked!.after)
    expect(play(62, 0.017, 0.5)[0]!.after).toBeGreaterThan(play(62, 0.017, 1)[0]!.after)
    expect(play(62, 0.18)[0]!.after).toBe(0.11)
  }
})

it('乐队鼓点不盖过连唱的重音，钢琴、拨弦和弓弦都保留字头的轻重', () => {
  const pcm = new DataView(new ArrayBuffer(22050 * 4 * 3))
  for (let i = 0; i < 22050 * 3; i++) {
    const sample = i >= 22050 && i < 22050 * 1.16 ? 9100 : 2700
    pcm.setInt16(4 * i, sample, true)
    pcm.setInt16(4 * i + 2, -sample, true)
  }
  const { engine, notes } = setup(pcm)
  const track = [note(0.8), note(1), note(1.2), note(1.4)]
  for (const n of track) n.expression!.brightness = Array(20).fill(35)
  track[1]!.velocity = 59
  track[1]!.expression!.pianoAccentDb = -1.2
  track[2]!.velocity = 73
  track[2]!.expression!.pianoAccentDb = 1
  const original = structuredClone(track)
  for (const tone of ['piano', 'acoustic', 'violin'] as const) {
    engine.changeTone(tone)
    for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start)
    const [weak, strong] = notes.slice(-3)
    const contrast = 20 * Math.log10(strong!.leadRms! / weak!.leadRms!)
    expect(contrast).toBeGreaterThan(1.6)
    expect(contrast).toBeLessThan(5)
    expect(strong!.velocity).toBeGreaterThan(weak!.velocity)
    expect(strong).toMatchObject({ at: 1.2, duration: 0.2, midi: 60 })
    engine.playDemo(track, 2, 0, 0.08, 0.75)
    expect(notes.at(-1)!.leadRms).toBe(strong!.leadRms)
  }
  expect(track).toEqual(original)
})

it('同一键同一力度按已记录的重音区别处理，不给无重音的连唱强加交替强弱', () => {
  const { engine, notes } = setup()
  const track = Array.from({ length: 5 }, (_, i) => note(i * 0.2))
  for (const n of track) n.expression!.brightness = Array(20).fill(35)
  engine.changeTone('flute')
  for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start)
  expect(new Set(notes.map((n) => n.leadRms)).size).toBe(1)
  track[1]!.expression!.pianoAccentDb = -1.5
  track[2]!.expression!.pianoAccentDb = 1.5
  engine.playDemo(track, 1, 0)
  engine.playDemo(track, 2, 0)
  const contrast = 20 * Math.log10(notes.at(-1)!.leadRms! / notes.at(-2)!.leadRms!)
  expect(contrast).toBeGreaterThan(1.5)
  expect(contrast).toBeLessThan(3.5)
})

it('气口另一侧、改谱后的空白曲线和孤立音不影响上一句的轻重', () => {
  const pcm = new DataView(new ArrayBuffer(22050 * 4 * 2))
  const { engine, notes } = setup(pcm)
  const track = [note(0), note(0.2), note(0.7), note(0.9)]
  for (const n of track) n.expression!.brightness = Array(20).fill(35)
  const first = () => {
    engine.playDemo(track, 1, 0.2)
    return notes.at(-1)!.leadRms
  }
  const quiet = first()
  for (let i = 16000; i < 30000; i++) pcm.setInt16(i * 4, 18500, true)
  expect(first()).toBe(quiet)
  track[2]!.start = 0.4
  track[2]!.seconds = 0.5
  expect(first()).toBeGreaterThan(quiet!)
  track[2]!.expression = undefined
  expect(first()).toBe(quiet)
  engine.playDemo(track, 2, 0.4)
  expect(notes.at(-1)!.contour).toBeUndefined()
  engine.playDemo([track[0]!], 0, 0)
  const one = notes.at(-1)!.leadRms
  track[0]!.expression!.brightness = undefined
  engine.playDemo([track[0]!], 0, 0)
  expect(notes.at(-1)!.leadRms).toBe(one)
})

it('弓弦和管乐仅跟随可信的滑入、支撑和收气，保留原调和续播曲线', () => {
  const { engine, notes } = setup()
  const n = note(0, 60, 0.64)
  const curve = n.expression!
  curve.brightness = Array(64).fill(38)
  curve.cents = curve.cents.map((_, i) => Math.round(-125 * Math.max(0, 1 - i / 11)))
  curve.levels = curve.levels.map((_, i) =>
    i < 28 ? 0.86 : i < 46 ? 1.18 : 1.18 - (i - 46) * 0.05,
  )
  const track = [n]
  const src = structuredClone(n)
  const play = (tone: Parameters<typeof engine.changeTone>[0], from = 0) => {
    engine.changeTone(tone)
    engine.playDemo(track, 0, 0, from, from ? 0.75 : 1)
    return notes.at(-1)!
  }
  const string = play('violin').line!.motion!
  expect(string).toBeInstanceOf(Float32Array)
  expect(string.length).toBe(50)
  expect(string[0]).toBeLessThan(-30)
  expect(Math.abs(string[24]!)).toBeLessThan(3)
  expect(string[29]!).toBeGreaterThan(string[5]! + 0.8)
  expect(string[49]!).toBeLessThan(-2)
  expect(play('violin', 0.36).line!.motion).toEqual(string)
  const wind = play('flute').line!.motion!
  expect(wind[0]!).toBeGreaterThan(string[0]!)
  expect(wind[0]!).toBeLessThan(0)
  const swell = play('organ').line!.motion!
  expect(swell).toHaveLength(50)
  expect(swell.every((v, i) => i % 2 || v === 0)).toBe(true)
  expect(swell[29]!).toBeGreaterThan(swell[5]! + 0.8)
  expect(play('organ', 0.36).line!.motion).toEqual(swell)
  expect(play('piano').line).toBeUndefined()
  expect(track[0]).toEqual(src)
})

it('长音中段可以收弱再展开，持续进入的乐队和一帧低谷都不会造成突然断气', () => {
  const play = (tone: Tone, from: number, to: number, backed = false) => {
    const pcm = new DataView(new ArrayBuffer(22050 * 4))
    if (backed) for (let i = 5700; i < 22050; i++) pcm.setInt16(i * 4, 18000, true)
    const { engine, notes } = setup(pcm)
    const n = note(0, 60, 0.96)
    n.expression!.levels.fill(0.48, from, to)
    n.expression!.brightness = Array(96).fill(32)
    engine.changeTone(tone)
    engine.playDemo([n], 0, 0)
    return notes[0]!.line!.motion!
  }
  for (const tone of [
    'violin',
    'cello',
    'erhu',
    'flute',
    'dizi',
    'clarinet',
    'saxophone',
    'trumpet',
    'horn',
    'trombone',
    'organ',
  ] as const) {
    const curve = play(tone, 32, 64)
    expect(curve[5]).toBe(0)
    expect(curve[25]).toBeLessThan(-4.5)
    expect(curve[43]).toBeCloseTo(0)
    expect(curve.every((v, i) => (i % 2 ? v >= -8 && v <= 2 : v === 0))).toBe(true)
    const transient = play(tone, 47, 48)
    expect(Math.abs(transient[25]!)).toBeLessThan(0.85)
    const supported = play(tone, 32, 64, true)
    expect(supported[25]!).toBeGreaterThan(curve[25]! + 0.9)
  }
})

it('不追踪孤立毛刺、弱气声、恒定偏音或粗时间刻度', () => {
  const { engine, notes } = setup()
  engine.changeTone('erhu')
  for (const test of ['spike', 'noise', 'flat', 'sparse']) {
    const n = note(0, 64, 0.4),
      c = n.expression!
    c.brightness = Array(40).fill(36)
    c.cents[2] = 160
    if (test === 'noise') {
      c.cents.fill(-130, 0, 8)
      c.levels.fill(0.18, 0, 8)
    }
    if (test === 'flat') c.cents.fill(-72)
    if (test === 'sparse') {
      c.step = 0.08
      c.cents.fill(-130, 0, 8)
    }
    engine.playDemo([n], 0, 0)
    const path = notes.at(-1)!.line!.motion
    if (test === 'sparse') expect(path).toBeUndefined()
    if (path) for (let i = 0; i < path.length; i += 2) expect(Math.abs(path[i]!)).toBeLessThan(1)
  }
})

it('连唱的短字头不会再次套用整段收气，连续元音的接音保留支撑', () => {
  const { engine, notes } = setup()
  engine.changeTone('trumpet')
  const track = [note(0, 60, 0.4), note(0.4, 62, 0.16), note(0.56, 64, 0.4)]
  for (const n of track) n.expression!.brightness = n.expression!.levels.map(() => 35)
  track[1]!.expression!.levels.fill(0.1, 6)
  track[2]!.expression!.levels.fill(0.1, 0, 4)
  engine.playDemo(track, 1, 0.4)
  engine.playDemo(track, 2, 0.56)
  const first = notes[0]!.line!.motion!
  for (let i = 1; i < first.length; i += 2) expect(first[i]!).toBeGreaterThan(-1)
  expect(notes[1]!.line!.motion![1]).toBeGreaterThan(-1.6)
})

it('跨音区重新运弓时连续发声仍能保留支撑，真正换气时允许收音', () => {
  const { engine, notes } = setup()
  engine.changeTone('cello')
  const pair = [note(0, 60, 0.55), note(0.55, 70, 0.5)]
  for (const n of pair) n.expression!.brightness = n.expression!.levels.map(() => 30)
  pair[0]!.expression!.levels.fill(0.16, -7)
  for (const n of [0, 10]) {
    pair[0]!.expression!.pianoDipDb = n
    engine.playDemo(pair, 0, 0)
    engine.playDemo(pair, 1, 0.55)
  }
  expect(notes[1]!.line!.entry).toBe(0)
  expect(notes[3]!.line!.entry).toBe(0)
  expect(notes[0]!.line!.motion!.at(-1)!).toBeGreaterThan(notes[2]!.line!.motion!.at(-1)! + 2)
})

it('弓弦和管乐在唱稳时抑制微小偏差，短暂回到本音时仍有收放', () => {
  const { engine, notes } = setup()
  const n = note(0, 64, 0.48)
  const curve = n.expression!
  curve.brightness = Array(48).fill(40)
  const play = (tone: Tone) => {
    engine.changeTone(tone)
    engine.playDemo([n], 0, 0)
    return notes.at(-1)!.line!.motion!
  }
  for (const tone of [
    'violin',
    'cello',
    'erhu',
    'flute',
    'dizi',
    'clarinet',
    'saxophone',
    'trumpet',
    'trombone',
    'horn',
  ] as const) {
    curve.cents.fill(0).fill(10, 0, 7)
    expect(Math.abs(play(tone)[0]!), tone).toBeLessThan(3)
    for (const sign of [-1, 1]) {
      curve.cents.fill(36 * sign).fill(0, 21, 27)
      const motion = play(tone)
      expect(sign * motion[20]!, tone).toBeGreaterThan(6)
      expect(motion[24]).toBe(0)
      expect(sign * motion[28]!, tone).toBeGreaterThan(6)
      expect(Math.abs(motion[8]!)).toBeLessThan(0.01)
      expect(motion.every((x, i) => i % 2 || Math.abs(x) <= 65)).toBe(true)
    }
  }
  expect(play('organ').every((v, i) => i % 2 || v === 0)).toBe(true)
  curve.cents.fill(36).fill(0, 21, 27)
  curve.levels.fill(0.08, 19, 27)
  const breath = play('violin')
  expect(Math.abs(breath[18]!)).toBeLessThan(0.01)
  expect(Math.abs(breath[28]!)).toBeLessThan(0.01)
  curve.levels.fill(1)
  curve.cents.fill(36)
  expect(play('violin').every((v, i) => i % 2 || v === 0)).toBe(true)
})

it('滑音速率限制只缩小突出点，不把滑音拖进已经唱准的中段', () => {
  const { engine, notes } = setup()
  engine.changeTone('violin')
  const n = note(0, 64, 0.2)
  n.expression!.brightness = n.expression!.levels.map(() => 30)
  n.expression!.cents.fill(-140, 0, 5)
  engine.playDemo([n], 0, 0)
  const motion = notes[0]!.line!.motion!
  expect(motion[0]).toBeLessThan(-20)
  expect(motion[16]).toBe(0)
  expect(motion[18]).toBe(0)
})

it('同键同采样档按重音和字头明暗选触弦音色，重播、续播和换乐器可复现', () => {
  const { engine, notes } = setup()
  const track = [note(0), note(0.2), note(0.4)]
  const [a, b, c] = track.map((n) => n.expression!)
  for (const curve of [a!, b!, c!]) curve.brightness = Array(20).fill(32)
  b!.pianoAccentDb = -1.4
  c!.pianoAccentDb = 1.4
  const play = (index: number, from = 0) => {
    engine.playDemo(track, index, 0, from)
    return notes.at(-1)!
  }
  const weak = play(1)
  const strong = play(2)
  expect(weak.tone).toBe(strong.tone)
  expect(weak.touch).toBe(strong.touch)
  expect(weak.contour!.warmth!).toBeGreaterThan(strong.contour!.warmth! + 0.16)
  expect(play(1).contour).toEqual(weak.contour)
  expect(play(1, 0.055).contour).toEqual(weak.contour)
  b!.brightness!.fill(72)
  expect(play(1).contour!.warmth!).toBeLessThan(weak.contour!.warmth!)
  for (const tone of ['acoustic', 'harp', 'box', 'marimba', 'guzheng', 'epiano'] as const) {
    engine.changeTone(tone)
    const soft = play(1)
    expect(soft.contour!.warmth!).toBeGreaterThan(play(2).contour!.warmth!)
    expect(soft.contour!.warmth!).toBeLessThanOrEqual(1)
  }
  b!.brightness = undefined
  expect(play(1).contour!.warmth).toBeUndefined()
  engine.beginTake()
  expect(play(2).contour).toBeUndefined()
})

it('只给有元音支撑、字尾持续收声的乐队示范收弓抬指，换字、跳转和变速不改落键', () => {
  const { engine, notes } = setup()
  const track = [note(0, 60, 0.32), note(0.32, 60)]
  for (const n of track) n.expression!.brightness = n.expression!.levels.map(() => 30)
  const curve = track[0]!.expression!
  const play = (speed = 1, offset = 0) => {
    engine.playDemo(track, 0, 0, offset, speed)
    return notes.at(-1)!
  }
  const clear = play()
  expect(clear.contour?.breath).toBeUndefined()
  curve.levels.fill(0.25, -8)
  const light = play()
  expect(light.contour!.breath?.dropDb).toBeGreaterThan(3)
  expect(light.contour!.breath!.seconds).toBeGreaterThanOrEqual(0.07)
  expect(light.contour!.breath!.seconds).toBeLessThan(0.15)
  expect(light.duration).toEqual(clear.duration)
  expect(light.midi).toEqual(clear.midi)
  expect(light.leadRms).toEqual(clear.leadRms)
  expect(play(1, 0.27).contour).toEqual(light.contour)
  expect(play(0.5).contour!.breath!.seconds).toBeCloseTo(light.contour!.breath!.seconds * 2)
  track[1]!.midi = 63
  for (const tone of [
    'acoustic',
    'epiano',
    'harp',
    'vibraphone',
    'violin',
    'flute',
    'organ',
  ] as const) {
    engine.changeTone(tone)
    const key = play()
    const closing = (key.line ?? key.contour)!.breath
    expect(closing!.dropDb).toBeGreaterThan(0)
    expect(closing!.dropDb).toBeLessThanOrEqual(9)
  }
  engine.beginTake()
  expect(play().line).toBeUndefined()
})

it('短暂的低谷、重新起声、长间隔、改谱、粗曲线和整颗弱音不推断字尾换气', () => {
  const { engine, notes } = setup()
  const test = (levels: number[], gap = 0, step = 0.01, edited = false) => {
    const track = [note(0, 60, 0.32), note(0.32 + gap)]
    const c = track[0]!.expression!
    c.levels = levels
    c.step = step
    c.brightness = levels.map(() => 30)
    c.cents = levels.map(() => 0)
    if (edited) track[1]!.expression = undefined
    engine.playDemo(track, 0, 0)
    expect(notes.at(-1)!.contour!.breath).toBeUndefined()
  }
  const vowel = () => Array(32).fill(1)
  test(vowel().fill(0.15, -2))
  test(vowel().fill(0.15, -9, -2))
  test(vowel().fill(0.15))
  test(vowel().fill(0.15, -7), 0.15)
  test(Array(8).fill(1).fill(0.1, -3), 0, 0.04)
  test(vowel().fill(0.15, -7), 0, 0.01, true)
})

it('已经渐弱的长字、元音很短的弱音和下一键弱起时减少额外收声', () => {
  const { engine, notes } = setup()
  function release(seconds: number, quiet: number, opening = 1) {
    const track = [note(0, 60, seconds), note(seconds, 62)]
    const [left, right] = track.map((n) => n.expression!)
    left!.brightness = left!.levels.map(() => 30)
    left!.levels.fill(0.28, -quiet)
    right!.levels.fill(opening, 0, 4)
    engine.playDemo(track, 0, 0)
    return notes.at(-1)!.contour!.breath!.dropDb
  }
  const base = release(0.32, 8)
  expect(release(0.32, 8, 0.32)).toBeLessThan(base)
  expect(release(0.22, 14)).toBeLessThan(base)
  expect(release(0.8, 19)).toBeLessThan(base)
})

it('元音一直连到下一键时保留琴身，真实气口、弱尾、缺表情和停顿不补尾音', () => {
  const { engine, notes } = setup()
  const track = [note(0, 60, 0.54), note(0.54, 62)]
  const [left, right] = track.map((n) => n.expression!)
  left!.brightness = left!.levels.map(() => 34)
  right!.brightness = right!.levels.map(() => 34)
  const play = (from = 0) => {
    engine.playDemo(track, 0, 0, from)
    return notes.at(-1)!
  }
  const sustained = play()
  expect(sustained.contour!.support).toBeGreaterThan(4)
  expect(play(0.32).contour).toEqual(sustained.contour)
  for (const tone of ['acoustic', 'guzheng', 'marimba', 'box', 'harp'] as const) {
    engine.changeTone(tone)
    expect(play().contour!.support).toBeGreaterThan(4)
  }
  engine.changeTone('piano')
  left!.pianoDipDb = 9
  const closed = play()
  expect(closed.contour!.support).toBe(0)
  expect(closed.leadRms).toBe(sustained.leadRms)
  left!.pianoDipDb = 0
  left!.levels.fill(0.18, -6)
  expect(play().contour!.support).toBe(0)
  left!.levels.fill(1)
  track[1]!.start = 0.58
  expect(play().contour!.support).toBe(0)
  track[1]!.start = 0.54
  track[1]!.expression = undefined
  expect(play().contour!.support).toBe(0)
})

it('按实测的短停唱制音，不把手改间隔、弱起和普通的连奏变成断奏', () => {
  const { engine, notes } = setup()
  const track = [note(0, 61, 0.14), note(0.22, 64)]
  for (const n of track) n.expression!.brightness = n.expression!.levels.map(() => 30)
  const curve = track[0]!.expression!
  const play = (speed = 1) => {
    engine.playDemo(track, 0, 0, 0, speed)
    return notes.at(-1)!
  }
  const dry = play()
  expect(dry.contour?.breath).toBeUndefined()
  curve.pianoDipDb = 5
  expect(play().contour?.breath).toBeUndefined()
  curve.pianoDipDb = 17
  const damp = play()
  expect(damp.contour?.breath?.dropDb).toBeGreaterThan(4)
  expect(damp.duration).toBe(dry.duration)
  expect(damp.leadRms).toBe(dry.leadRms)
  expect(play(0.5).contour!.breath!.seconds).toBeCloseTo(damp.contour!.breath!.seconds * 2)
  for (const tone of ['acoustic', 'flute', 'epiano', 'violin'] as const) {
    engine.changeTone(tone)
    const active = play()
    expect((active.line ?? active.contour)?.breath?.dropDb).toBeGreaterThan(0)
    track[1]!.start = 0.6
    const rest = play()
    expect((rest.line ?? rest.contour)?.breath).toBeUndefined()
    track[1]!.start = 0.22
  }
  track[1]!.expression = undefined
  expect(play().line?.breath).toBeUndefined()
})
