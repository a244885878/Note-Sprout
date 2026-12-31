import { afterEach, expect, it, vi } from 'vitest'
import { createNative } from '../../../electron/renderer/playback/audio'
import { backingLevel, phraseTarget, prepareMix } from '../../../electron/renderer/playback/demoMix'
import { shapePhrases } from '../../../electron/renderer/phrase/phraseDynamics'
import { finishRelease, phraseRelease } from '../../../electron/renderer/phrase/phraseRelease'
import { linePoints, type Command, type LeadLine, type Studio } from '../../../electron/host/bridge'
import { toneLabels, type Tone } from '../../../src/piano/tones/timbres'
import type { DemoEvent } from '../../../src/library/score/phrasing'

afterEach(() => vi.unstubAllGlobals())

// 同一个键，重心在中间。字头有强弱差别，后半音仍然持平。
function phrase(): DemoEvent[] {
  return [0.71, 0.85, 1, 1.18, 1, 0.85, 0.71].map((power, i) => ({
    midi: 60,
    start: i * 0.3,
    seconds: 0.3,
    velocity: 65,
    expression: {
      step: 0.01,
      backingDb: -22,
      levels: Array.from({ length: 30 }, (_, k) => (k < 14 ? power : 1)),
      brightness: Array(30).fill(40),
      cents: Array(30).fill(0),
    },
  }))
}

function bed(first = 2400, last = first) {
  const pcm = new DataView(new ArrayBuffer(5 * 4 * 22050))
  for (let i = 0; i < 5 * 22050; i++) {
    const x = first + Math.min(1, i / 44100) * (last - first)
    pcm.setInt16(4 * i, x, true)
    pcm.setInt16(4 * i + 2, -x, true)
  }
  return pcm
}

function play(samples: DataView, run: DemoEvent[], tone: Tone = 'piano', speed = 1, offset = 0) {
  vi.stubGlobal('AudioContext', class {})
  const queue: Command[] = []
  const studio = {
    time: () => 0,
    load() {},
    send: (c: Command) => queue.push(c),
  } as unknown as Studio
  const engine = createNative(studio, tone)
  engine.beginTake()
  engine.nativeBand({ paused: true, pause() {} } as HTMLAudioElement, 0.25, samples, true)
  const track = engine.prepareDemo(run, speed)
  for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start, offset, speed)
  return queue.flatMap((c) => (c.type === 'strike' ? [c.note] : []))
}

it('全部音色按整句字头起伏，保持原有时间、力度分区和可复现的重心', () => {
  const track = phrase()
  const original = structuredClone(track)
  const pcm = bed()
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const notes = play(pcm, track, tone)
    const levels = notes.map((n) => 20 * Math.log10(n.leadRms!))
    const peak = levels[3]!
    expect(peak - levels[0]!, tone).toBeGreaterThan(1.6)
    expect(peak - levels[6]!, tone).toBeGreaterThan(1.6)
    expect(levels.slice(0, 4)).toEqual(levels.slice(0, 4).sort((x, y) => x - y))
    expect(levels.slice(3)).toEqual(levels.slice(3).sort((x, y) => y - x))
    expect(notes.map((n) => n.at)).toEqual(track.map((n) => n.start))
    expect(notes.every((n) => n.midi === 60 && n.duration === 0.3)).toBe(true)
    expect(new Set(notes.map((n) => n.velocity)).size).toBe(1)
    expect(notes.map((n) => n.leadRms)).toEqual(play(pcm, track, tone).map((n) => n.leadRms))
  }
  expect(track).toEqual(original)
})

it('持续的强伴奏托起整句，保留首尾弱音、重音位置和原有触键', () => {
  const track = phrase()
  const medium = bed(12000)
  const strong = bed(13000)
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const a = play(medium, track, tone)
    const b = play(strong, track, tone)
    const db = b.map((n, i) => 20 * Math.log10(n.leadRms! / a[i]!.leadRms!))
    expect(db[0], tone).toBeGreaterThan(0.3)
    expect(Math.max(...db) - Math.min(...db), tone).toBeLessThan(0.001)
    expect(Math.max(...b.map((n) => n.leadRms!)), tone).toBeLessThan(0.18)
    expect(b.map((n) => n.velocity)).toEqual(a.map((n) => n.velocity))
    expect(b.map((n) => n.leadRms)).toEqual(
      play(strong, track, tone, 0.5, 0.12).map((n) => n.leadRms),
    )
  }
})

it('最强音触顶时仍能托住同句的轻带音，保留重心和原来相邻的强弱方向', () => {
  const track = phrase()
  for (const [i, n] of track.entries()) {
    n.start = 0.15 * i
    n.seconds = 0.15
  }
  const target = new Float64Array(track.length).fill(0.12)
  target[3] = 0.18
  const floor = new Float64Array(track.length).fill(-36)
  floor[3] = 20 * Math.log10(0.18)
  const pressure = new Float64Array(track.length).fill(-100)
  const bed = new Float64Array(track.length).fill(-14)
  function gains() {
    const boost = new Float64Array(track.length)
    shapePhrases(track, target, floor, boost, { pressure, bed })
    return Array.from(target, (v, i) => 20 * Math.log10(v) + boost[i]!)
  }
  const base = gains()
  pressure[0] = -15
  const lifted = gains()
  expect(lifted[0]! - base[0]!).toBeGreaterThan(0.15)
  expect(lifted[3]).toBeCloseTo(base[3]!, 6)
  expect(Math.max(...lifted)).toBeCloseTo(20 * Math.log10(0.18), 6)
  for (let i = 1; i < lifted.length; i++) {
    const before = base[i]! - base[i - 1]!
    const after = lifted[i]! - lifted[i - 1]!
    expect(Math.sign(after)).toBe(Math.sign(before))
    expect(Math.abs(after)).toBeGreaterThanOrEqual(0.8 * Math.abs(before) - 1e-8)
  }
})

it('伴奏持续变化时保留快速换音的触键，较长的音才跟随句内起伏', () => {
  const track = phrase()
  const target = new Float64Array(track.length).fill(0.08)
  const floor = new Float64Array(track.length).fill(-36)
  const bed = Float64Array.of(-19, -19, -18, -17, -16, -15, -14)
  function gains(durations: number[], masked: boolean) {
    let start = 0
    for (const [i, n] of track.entries()) {
      n.start = start
      n.seconds = durations[i]!
      start += n.seconds
    }
    const pressure = new Float64Array(track.length).fill(-100)
    if (masked) pressure[3] = 20 * Math.log10(0.08) + 0.75
    const boost = new Float64Array(track.length)
    shapePhrases(track, target, floor, boost, { pressure, bed })
    return Array.from(boost)
  }
  const fast = Array(track.length).fill(0.15)
  const mixed = [0.3, 0.3, 0.15, 0.3, 0.15, 0.3, 0.3]
  expect(gains(fast, true)).toEqual(gains(fast, false))
  const original = gains(mixed, false)
  const covered = gains(mixed, true)
  expect(Math.max(...covered)).toBe(covered[3])
  for (const i of [2, 4]) {
    const contrast = covered[3]! - covered[i]!
    expect(contrast).toBeGreaterThan(0.5)
    expect(contrast).toBeLessThan(original[3]! - original[i]!)
    expect(covered[i]).toBeGreaterThan(covered[i === 2 ? 1 : 5]!)
  }
})

it('伴奏渐强或渐弱时，局部补偿不会把次重音也推到主重音的上限', () => {
  for (const direction of [1, -1]) {
    const second = 6 - 5 * direction
    const loud = 6 + 6 * direction
    const track = Array.from({ length: 13 }, (_, i) => {
      const n = phrase()[2]!
      n.start = i * n.seconds
      if (i === second) n.velocity = 83
      if (i === 6) {
        n.velocity = 85
        n.expression!.pianoAccentDb = 0.5
      }
      return n
    })
    const target = Float64Array.from(track, (_, i) => {
      const below = i === 6 ? 0 : i === second ? 0.5 : 3
      return 0.18 * 10 ** (-below / 20)
    })
    const bed = Float64Array.from(track, (_, i) => -14 + (i - 6) * direction)
    const pressure = new Float64Array(track.length).fill(-100)
    const floor = new Float64Array(track.length).fill(-36)
    pressure[loud] = bed[loud]! - 8.5
    floor[loud] = pressure[loud]! - 0.4
    const boost = new Float64Array(track.length)
    shapePhrases(track, target, floor, boost, { pressure, bed })
    const db = Array.from(target, (v, i) => 20 * Math.log10(v) + boost[i]!)
    expect(db[6]).toBeCloseTo(20 * Math.log10(0.18), 6)
    expect(db[6]! - db[second]!).toBeGreaterThan(0.1)
    expect(db[second]).toBeGreaterThan(Math.max(...db.filter((_, i) => i !== 6 && i !== second)))
  }
})

it('整句保护服从最响音的余量，不跨换气，也不替没有动态依据的曲谱加重音', () => {
  const run = phrase()
  const track = [...run, ...run.map((n) => ({ ...n, start: n.start + 2.3 }))]
  const target = new Float64Array(track.length).fill(0.09)
  const floor = new Float64Array(track.length).fill(-36)
  const pressure = new Float64Array(track.length).fill(-100)
  function levels() {
    const boost = new Float64Array(track.length)
    shapePhrases(track, target, floor, boost, { pressure })
    return Array.from(boost)
  }
  const original = levels()
  pressure[0] = -13
  const lifted = levels()
  expect(lifted.slice(run.length)).toEqual(original.slice(run.length))
  for (let i = 0; i < run.length; i++) expect(lifted[i]! - original[i]!).toBeCloseTo(1)
  target.fill(0.18)
  const limited = levels()
  pressure[0] = -100
  expect(limited).toEqual(levels())
  for (const n of track) n.expression!.levels.fill(1)
  target.fill(0.09)
  pressure[0] = -13
  expect(levels().every((db) => db === 0)).toBe(true)
})

it('长句逐步推进再回落，整句的力度差大于单独字头，保留轻重对称性', () => {
  const track = Array.from({ length: 25 }, (_, i) => {
    const n = phrase()[2]!
    n.start = i * 0.2
    n.seconds = 0.2
    n.velocity = 74 - Math.abs(i - 12)
    const c = n.expression!
    c.pianoAccentDb = 0.1
    c.levels = Array(20).fill(1)
    c.brightness = Array(20).fill(35)
    c.cents = Array(20).fill(0)
    return n
  })
  const pcm = bed()
  const levels = play(pcm, track).map((n) => 20 * Math.log10(n.leadRms!))
  expect(levels[12]! - levels[0]!).toBeGreaterThan(2.3)
  for (let i = 0; i < 12; i++) {
    expect(levels[i]).toBeCloseTo(levels[24 - i]!)
    expect(levels[i + 1]! - levels[i]!).toBeGreaterThan(0.1)
    expect(levels[i + 1]! - levels[i]!).toBeLessThan(0.4)
  }
})

it('伴奏托起轻带音时，紧邻的重音仍有空间，不能再把轻带音压下去', () => {
  const track = phrase()
  for (const n of track) n.expression!.levels.fill(1)
  const weak = track[3]!
  weak.velocity -= 12
  weak.expression!.pianoAccentDb = -1
  const target = new Float64Array(track.length).fill(10 ** (-23 / 20))
  target[3] = 10 ** (-22 / 20)
  const floor = new Float64Array(track.length).fill(-36)
  floor[3] = -22
  const boost = new Float64Array(track.length)
  shapePhrases(track, target, floor, boost)
  const levels = Array.from(target, (rms, i) => 20 * Math.log10(rms) + boost[i]!)
  expect(levels[3]).toBeCloseTo(-22)
  for (const i of [2, 4]) {
    expect(levels[i]! - levels[3]!).toBeGreaterThan(0.55)
    expect(boost[i]).toBeLessThanOrEqual(2.25)
  }
})

it('留白达到收句条件时，下一句的重音不再改变前一句的力度', () => {
  const first = phrase()
  const next = phrase().map((n) => ({ ...n, start: n.start + 2.1 + 0.165 }))
  const track = [...first, ...next]
  const gains = () => {
    const target = new Float64Array(track.length).fill(0.08)
    const floor = new Float64Array(track.length).fill(-36)
    const boost = new Float64Array(track.length)
    shapePhrases(track, target, floor, boost)
    return boost.slice(0, first.length)
  }
  const before = gains()
  for (const n of next) n.velocity += 18
  expect(gains()).toEqual(before)
})

it('伴奏和主奏反向变化时，首尾三音仍然保有谱上的渐强和回落', () => {
  const track = Array.from({ length: 9 }, (_, i) => {
    const note = phrase()[2]!
    note.seconds = 0.25
    note.start = i * 0.25
    note.expression!.pianoAccentDb = 0.1
    note.expression!.levels = Array(25).fill(1)
    note.expression!.brightness = Array(25).fill(40)
    note.expression!.cents = Array(25).fill(0)
    return note
  })
  for (const direction of [1, -1]) {
    const pcm = direction > 0 ? bed(14000, 2200) : bed(2200, 14000)
    for (const [i, n] of track.entries()) n.velocity = 67 + direction * (i - 4)
    for (const tone of Object.keys(toneLabels) as Tone[]) {
      const notes = play(pcm, track, tone)
      const level = notes.map((n) => 20 * Math.log10(n.leadRms!))
      const mean = (x: number[]) => x.reduce((a, b) => a + b, 0) / x.length
      const difference = mean(level.slice(-3)) - mean(level.slice(0, 3))
      expect(direction * difference, tone).toBeGreaterThan(direction > 0 ? 0.35 : 0.7)
      expect(Math.max(...notes.map((n) => n.leadRms!))).toBeLessThanOrEqual(0.18)
      for (let i = 1; i < level.length; i++)
        expect(Math.abs(level[i]! - level[i - 1]!), tone).toBeLessThan(0.6)
    }
  }
})

it('忽略孤立的鼓点、瞬时停顿和低于伴奏有效范围的底噪起伏', () => {
  const track = phrase()
  const target = new Float64Array(track.length).fill(0.09)
  const floor = new Float64Array(track.length).fill(-36)
  const pressure = new Float64Array(track.length).fill(-100)
  function gains(levels: number[]) {
    const boost = new Float64Array(track.length)
    shapePhrases(track, target, floor, boost, { pressure, bed: Float64Array.from(levels) })
    return boost
  }
  const steady = gains(Array(7).fill(-18))
  expect(gains([-18, -18, -8, -18, -18, -18, -18])).toEqual(steady)
  expect(gains([-18, -18, -18, -18, -60, -18, -18])).toEqual(steady)
  expect(gains([-65, -65, -65, -60, -50, -45, -40])).toEqual(steady)
  expect(gains([-25, -25, -24, -20, -17, -15, -14])).not.toEqual(steady)
})

function linkedPair() {
  const track = phrase().slice(2, 4)
  const left = track[0]!.expression!
  left.pianoDipDb = 2.8
  left.levels.fill(0.76, -3)
  track[1]!.midi = 62
  return track
}

it('轻收与换气分别处理，保留全部音色的时值、重音、续播和变速位置', () => {
  const pcm = bed()
  const pair = linkedPair()
  const original = structuredClone(pair)
  const joined = linkedPair()
  joined[0]!.expression!.levels.fill(1)
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const plain = play(pcm, joined, tone)[0]!
    const note = play(pcm, pair, tone)[0]!
    const shape = (note.line ?? note.contour)!
    expect(shape.breath?.dropDb, tone).toBeGreaterThan(0)
    expect(shape.breath!.dropDb).toBeLessThanOrEqual(3.6)
    expect(shape.breath!.seconds).toBeLessThan(0.06)
    expect(note.duration).toBe(plain.duration)
    expect(note.at).toBe(plain.at)
    expect(note.leadRms).toBe(plain.leadRms)
    const resumed = play(pcm, pair, tone, 1, 0.26)[0]!
    expect(resumed.line ?? resumed.contour).toEqual(shape)
    const slow = play(pcm, pair, tone, 0.5)[0]!
    expect((slow.line ?? slow.contour)!.breath!.seconds).toBeCloseTo(2 * shape.breath!.seconds, 6)
  }
  expect(pair).toEqual(original)
})

it('连续元音留一点余振，短促触键、重复音和饱满的下一键不延长余响', () => {
  const pcm = bed()
  for (const tone of ['piano', 'marimba', 'box', 'vibraphone'] as const) {
    const pair = linkedPair()
    const first = pair[0]!
    const next = pair[1]!
    first.expression!.levels.fill(1)
    first.expression!.pianoDipDb = 0
    next.expression!.levels.fill(1)
    const shape = () => play(pcm, pair, tone)[0]!.contour!
    const linked = shape()
    next.expression!.levels.fill(1.2)
    const full = shape()
    expect(linked.after, tone).toBeGreaterThan(full.after + 0.001)
    expect(linked.after, tone).toBeLessThanOrEqual(full.after + 0.012)
    expect(linked.before).toBeLessThanOrEqual(full.before)
    expect(linked.breath).toBeUndefined()
    const unchanged = () => {
      const strong = shape()
      next.expression!.levels.fill(1)
      expect(shape().after, tone).toBe(strong.after)
      next.expression!.levels.fill(1.2)
    }
    next.midi = first.midi
    unchanged()
    next.midi += 2
    first.seconds = 0.13
    next.start = first.start + first.seconds
    unchanged()
  }
})

it('快句中有连续回落才略早松弓，保持交接时间、起音和原始曲线', () => {
  const pair = linkedPair()
  const first = pair[0]!
  first.seconds = 0.15
  pair[1]!.start = first.start + first.seconds
  const c = first.expression!
  c.pianoDipDb = 4.8
  c.levels = Array(15).fill(1)
  c.brightness = Array(15).fill(36)
  c.cents = Array(15).fill(0)
  const pcm = bed()
  const run = () => play(pcm, pair, 'violin')
  const steady = run()
  c.levels.fill(0.55, -1)
  expect(run()[0]!.line!.before).toBe(steady[0]!.line!.before)
  c.levels.fill(0.68, -3)
  const source = structuredClone(pair)
  const actual = run()
  expect(actual[0]!.line!.before).toBeGreaterThan(steady[0]!.line!.before + 0.002)
  expect(actual[0]!.line!.before).toBeLessThanOrEqual(steady[0]!.line!.before + 0.018)
  expect(actual[0]!.line!.after).toBe(steady[0]!.line!.after)
  expect(actual[1]!.at).toBe(steady[1]!.at)
  expect(actual[0]!.duration).toBe(steady[0]!.duration)
  expect(play(pcm, pair, 'violin', 1, 0.1)[0]!.line).toEqual(actual[0]!.line)
  expect(pair).toEqual(source)
  for (const speed of [0.5, 1, 1.5]) {
    const shape = play(pcm, pair, 'violin', speed)[0]!.line!
    expect(shape.before * speed).toBeLessThanOrEqual(first.seconds - 0.12 + 1e-8)
  }
})

it('低谷和两侧元音必须同时可靠，单帧噪声、改谱和休止不加制音', () => {
  const pcm = bed()
  const pair = linkedPair()
  const left = pair[0]!.expression!
  const right = pair[1]!
  const breath = () => play(pcm, pair, 'violin')[0]!.line!.breath
  const light = breath()!
  right.velocity += 18
  expect(breath()!.dropDb).toBeLessThan(light.dropDb)
  right.velocity -= 18
  left.levels.fill(1).fill(0.1, -1)
  expect(breath()).toBeUndefined()
  left.levels.fill(0.62, -3).fill(1, -1)
  expect(breath()).toBeUndefined()
  left.levels.fill(0.76, -3)
  left.pianoDipDb = 0
  expect(breath()).toBeUndefined()
  left.pianoDipDb = 2.8
  right.start += 0.05
  expect(breath()).toBeUndefined()
  right.start -= 0.05
  right.expression!.levels.fill(0.28)
  expect(breath()).toBeUndefined()
  right.expression = undefined
  expect(breath()).toBeUndefined()
})

it('扣除同键抬指已有的制音，重奏仍允许真正换气', () => {
  const pcm = bed()
  const pair = linkedPair()
  const release = () => play(pcm, pair)[0]!.contour!.breath
  const light = release()!
  pair[1]!.midi = pair[0]!.midi
  expect(release()).toBeUndefined()
  pair[0]!.expression!.levels.fill(0.22, -7)
  const deep = release()!
  expect(deep.seconds).toBeGreaterThan(light.seconds)
  expect(deep.dropDb).toBeGreaterThan(3.6)
})

it('句末明确收弱时按乐器轻收，留住起音和原谱时值，续播沿用同一段收声', () => {
  const pcm = bed()
  const tail = phrase().slice(-1)
  const soft = structuredClone(tail)
  soft[0]!.expression!.levels.fill(0.65, -9).fill(0.2, -5)
  const weight = new Map<Tone, number>()
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const plain = play(pcm, tail, tone)[0]!
    const note = play(pcm, soft, tone)[0]!
    const old = (plain.contour ?? plain.line)!
    const end = (note.contour ?? note.line)!
    expect(old.breath, tone).toBeUndefined()
    expect(end.breath?.dropDb, tone).toBeGreaterThan(3)
    expect(end.breath!.dropDb).toBeLessThanOrEqual(9)
    expect(end.breath!.seconds).toBeLessThanOrEqual(note.duration - 0.14)
    expect(end.after).toBeLessThan(old.after)
    expect(end.before).toBeGreaterThan(0)
    expect(end.before).toBeLessThanOrEqual(0.05)
    expect(note.leadRms).toBe(plain.leadRms)
    expect(note.at).toBe(plain.at)
    expect(note.duration).toBe(plain.duration)
    const resumed = play(pcm, soft, tone, 1, 0.23)[0]!
    expect(resumed.contour ?? resumed.line).toEqual(end)
    const slow = play(pcm, soft, tone, 0.5)[0]!
    const scaled = (slow.contour ?? slow.line)!
    expect(scaled.breath!.seconds).toBeCloseTo(2 * end.breath!.seconds)
    weight.set(tone, end.breath!.dropDb)
  }
  expect(weight.get('marimba')!).toBeLessThan(weight.get('piano')!)
  expect(weight.get('flute')!).toBeLessThan(weight.get('organ')!)
})

it('句尾要有持续收弱的依据，保留弱音、延音、重新起声和改谱边界', () => {
  const pcm = bed()
  const first = phrase()[0]!
  const c = first.expression!
  const next = { ...phrase()[1]!, start: 0.6 }
  const end = () => play(pcm, [first, next])[0]!.contour!
  c.levels.fill(0.25)
  expect(end().breath).toBeUndefined()
  c.levels.fill(1).fill(0.1, -2)
  expect(end().breath).toBeUndefined()
  c.levels.fill(1).fill(0.2, -8, -2)
  expect(end().breath).toBeUndefined()
  c.levels.fill(1).fill(0.2, -8)
  expect(end().breath!.dropDb).toBeGreaterThan(3)
  next.expression = undefined
  expect(end().breath).toBeUndefined()
  c.brightness = undefined
  expect(play(pcm, [first])[0]!.contour!.breath).toBeUndefined()
})

it('已很轻的句尾遇到明亮气声时少收，正常元音仍可继续渐弱', () => {
  const note = phrase()[2]!
  const c = note.expression!
  c.levels.fill(0.29, -16).fill(0.22, -9).fill(0.13, -5)
  const ending = () => phraseRelease(note, undefined, 1)
  const vowel = ending()!
  c.brightness!.fill(95, -5)
  const airy = ending()!
  expect(vowel.depth).toBeGreaterThan(0.4)
  expect(airy.depth).toBeLessThan(vowel.depth / 3)
  expect(airy.depth).toBeGreaterThan(0)
  c.brightness!.pop()
  expect(ending()).toBeUndefined()
})

it('急收只提前松弓或抬指，保留明确的余响并遵守时长和制音上限', () => {
  const pcm = bed()
  const note = phrase()[2]!
  note.start = 0
  const c = note.expression!
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const ending = (level: number) => {
      c.levels.fill(1).fill(0.65, -9).fill(level, -5)
      const n = play(pcm, [note], tone)[0]!
      return (n.line ?? n.contour)!
    }
    const firm = ending(0.35)
    const steep = ending(0.15)
    expect(steep.before, tone).toBeGreaterThan(firm.before)
    expect(steep.before).toBeLessThanOrEqual(0.05)
    expect(steep.after).toBeCloseTo(firm.after, 6)
    expect(steep.after).toBeGreaterThan(0.05)
    expect(steep.breath!.dropDb).toBeLessThanOrEqual(9)
  }
})

it('末尾才放松的乐句晚一点收，前 140 毫秒仍然留给起音', () => {
  const sample = phrase()[2]!
  const levels = sample.expression!.levels
  levels.fill(1).fill(0.47, -5)
  const even = phraseRelease(sample, undefined, 1)!
  // 两段末尾 50 毫秒的总功率相等，后一段到最后 20 毫秒才收住。
  const first = Math.sqrt((5 * 0.47 ** 2 - 2 * 0.2 ** 2) / 3)
  levels.fill(first, -5).fill(0.2, -2)
  const late = phraseRelease(sample, undefined, 1)!
  expect(late.seconds).toBeLessThan(even.seconds - 0.005)
  expect(late.depth).toBeGreaterThanOrEqual(even.depth)
  expect(late.seconds).toBeLessThanOrEqual(sample.seconds - 0.14)
  expect(phraseRelease(sample, undefined, 0.5)!.seconds).toBeCloseTo(2 * late.seconds)
})

it('明确急收时保留弓压的下降，拨弦逐渐制音，两者都保留自然余响', () => {
  const note = phrase()[2]!
  note.start = 0
  note.seconds = 0.48
  const c = note.expression!
  c.brightness = Array(48).fill(38)
  c.cents = Array(48).fill(0)
  c.levels = Array(48).fill(1).fill(0.55, -9).fill(0.12, -5)
  const release = phraseRelease(note, undefined, 1)!
  const motion = Float32Array.from({ length: 2 * linePoints }, (_, i) =>
    i % 2 ? (-6 * Math.floor(i / 2)) / (linePoints - 1) : 0,
  )
  const line: LeadLine = { entry: 0, attack: 0.005, before: 0, after: 0.1, endDb: 0, motion }
  const bowed = finishRelease('violin', line, release)
  expect(bowed.motion).toBe(motion)
  expect(bowed.breath!.dropDb).toBeGreaterThan(8.8)
  expect(bowed.breath!.dropDb).toBeLessThanOrEqual(9)
  expect(bowed.after).toBeGreaterThan(0.05)

  const pcm = bed()
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const struck = play(pcm, [note], tone)[0]!.contour
    if (!struck) continue
    const loss = struck.damping!
    expect(loss.at(-1), tone).toBeGreaterThan(6.5)
    expect(
      loss.every((v, i) => v >= 0 && v <= 8 && (!i || v >= loss[i - 1]!)),
      tone,
    ).toBe(true)
    expect(struck.after, tone).toBeGreaterThan(0.05)
    expect(play(pcm, [note], tone, 1, 0.34)[0]!.contour).toEqual(struck)
  }
})

it('轻收保留短音，进入稳定余振的马林巴长音可逐渐加深制音', () => {
  const ending = (length: number) => {
    const note = phrase()[2]!
    note.start = 0
    note.seconds = length / 100
    const c = note.expression!
    c.levels = Array(length).fill(1).fill(0.64, -5)
    c.brightness = Array(length).fill(35)
    c.cents = Array(length).fill(0)
    const gain = (tone: Tone) => play(bed(), [note], tone)[0]!.contour!.breath!.dropDb
    return { piano: gain('piano'), wood: gain('marimba') }
  }
  const short = ending(24)
  const held = ending(65)
  expect(held.piano).toBeGreaterThan(short.piano)
  expect(held.wood / held.piano).toBeGreaterThan(short.wood / short.piano)
  expect(held.wood).toBeLessThan(held.piano)
})

it('击弦后只跟随持续到末端的弱化，琴身制音与续播位置一致', () => {
  const sample = phrase()[2]!
  sample.start = 0
  sample.seconds = 0.72
  const c = sample.expression!
  c.brightness = Array(72).fill(34)
  c.cents = Array(72).fill(0)
  c.levels = Array.from({ length: 72 }, (_, i) =>
    i < 24 ? 1 : i < 39 ? 0.48 : i < 48 ? 0.85 : 0.35,
  )
  const original = structuredClone(sample)
  const pcm = bed()
  for (const tone of [
    'piano',
    'epiano',
    'acoustic',
    'electric',
    'bass',
    'harp',
    'box',
    'vibraphone',
    'marimba',
    'guzheng',
  ] as const) {
    const path = play(pcm, [sample], tone)[0]!.contour!.damping!
    expect(path, tone).toHaveLength(linePoints)
    expect(path[0]).toBe(0)
    expect(path[5]).toBe(0)
    expect(path.every((v, i) => v >= 0 && v <= 8 && (!i || v >= path[i - 1]!))).toBe(true)
    expect(path[11]!).toBeLessThan(1.5)
    expect(path[21]!).toBeGreaterThan(4)
    expect(play(pcm, [sample], tone, 1, 0.4)[0]!.contour!.damping).toEqual(path)
  }
  expect(sample).toEqual(original)
  const get = () => play(pcm, [sample])[0]!.contour!.damping
  c.levels.fill(1, -14)
  expect(get()).toBeUndefined()
  c.levels.fill(0.22)
  expect(get()).toBeUndefined()
  c.levels.fill(1, 0, 22)
  c.step = 0.04
  expect(get()).toBeUndefined()
  c.step = 0.01
  const rest = { ...phrase()[0]!, start: 0.86, expression: undefined }
  expect(play(pcm, [sample, rest])[0]!.contour!.damping).toBeUndefined()
})

it('句中长音连续三段变轻才展开回落，起音、余响、速度和续播位置独立', () => {
  const note = phrase()[2]!
  note.start = 0
  note.seconds = 0.6
  const c = note.expression!
  c.brightness = Array(60).fill(34)
  c.cents = Array(60).fill(0)
  c.levels = Array(60).fill(1).fill(0.25, -20)
  const next = { ...phrase()[2]!, start: 0.65, midi: 62 }
  const track = [note, next]
  const original = structuredClone(track)
  const pcm = bed()
  for (const tone of Object.keys(toneLabels) as Tone[]) {
    const sound = (speed: number, at = 0) => play(pcm, track, tone, speed, at)[0]!
    const current = sound(1)
    const shape = (current.line ?? current.contour)!
    expect(shape.breath?.dropDb, tone).toBeGreaterThan(2)
    expect(shape.breath!.dropDb).toBeLessThanOrEqual(3.8)
    expect(shape.breath!.seconds).toBeGreaterThan(0.17)
    expect(current.duration).toBe(0.6)
    for (const speed of [0.5, 1, 1.5]) {
      const n = sound(speed, 0.45)
      const resumed = (n.contour ?? n.line)!
      expect(resumed.breath!.dropDb).toBeCloseTo(shape.breath!.dropDb)
      expect(resumed.breath!.seconds).toBeCloseTo(Math.min(0.32, shape.breath!.seconds / speed))
      expect(n.leadRms).toBe(current.leadRms)
    }
  }
  expect(track).toEqual(original)
})

it('句内长音保留中段低谷后的再起、单帧变化和改谱边界', () => {
  const note = phrase()[2]!
  note.start = 0
  note.seconds = 0.6
  const c = note.expression!
  c.brightness = Array(60).fill(35)
  c.cents = Array(60).fill(0)
  const next = { ...phrase()[2]!, start: 0.65, midi: 64 }
  const shape = () => play(bed(), [note, next], 'flute')[0]!.line!
  c.levels = Array(60).fill(1).fill(0.25, -20).fill(1, -2)
  expect(shape().breath).toBeUndefined()
  c.levels.fill(1).fill(0.2, -1)
  expect(shape().breath).toBeUndefined()
  c.levels.fill(0.25, -20)
  expect(shape().breath).toBeDefined()
  expect(play(bed(20000), [note, next], 'flute')[0]!.line!.breath).toBeUndefined()
  const entering = bed(1800)
  for (let i = 5513; i < entering.byteLength / 4; i++) {
    entering.setInt16(i * 4, 20000, true)
    entering.setInt16(i * 4 + 2, -20000, true)
  }
  expect(play(entering, [note, next], 'electric')[0]!.contour!.breath).toBeUndefined()
  next.expression = undefined
  expect(shape().breath).toBeUndefined()
})

it('收弓不会重复扣除已有的气息渐弱，也不把滑音当作音量变化', () => {
  function loss(cents: number, db: number) {
    const motion = Float32Array.from({ length: 2 * linePoints }, (_, i) =>
      i % 2 ? (db * Math.floor(i / 2)) / (linePoints - 1) : cents,
    )
    const line: LeadLine = {
      entry: 0,
      attack: 0.005,
      before: 0,
      after: 0.085,
      endDb: 0,
      motion,
    }
    const result = finishRelease('violin', line, {
      depth: 0.6,
      steep: 0,
      held: 0,
      seconds: 0.09,
      duration: 0.22,
    })
    expect(result.motion).toBe(motion)
    return result.breath!.dropDb
  }
  expect(loss(-50, -6)).toBeLessThan(loss(-50, 0) - 2)
  expect(loss(50, -6)).toBeCloseTo(loss(-50, -6))
  expect(loss(0, 2)).toBeCloseTo(loss(0, 0))
})

it('伴奏渐弱时主奏可以渐强，力度有界且短暂的强伴奏不主导乐句', () => {
  const track = phrase()
  const pcm = bed(6400, 1900)
  for (const [i, n] of track.entries()) {
    n.expression!.levels.fill(1)
    n.velocity = 56 + 3 * i
    n.expression!.pianoAccentDb = (i - 3) * 0.18
  }
  const levels = play(pcm, track).map((n) => n.leadRms!)
  expect(20 * Math.log10(levels.at(-1)! / levels[0]!)).toBeGreaterThan(1.5)
  for (const [i, n] of track.entries()) {
    const previous = phraseTarget(track, i, backingLevel(n, pcm), pcm)!
    expect(Math.abs(20 * Math.log10(levels[i]! / previous))).toBeLessThanOrEqual(2.251)
    expect(levels[i]).toBeLessThanOrEqual(0.18)
  }
})

it('乐句强弱不跨休止或手改位置，平直的重复触键没有额外起伏', () => {
  const pcm = bed()
  const run = phrase()
  const second = phrase().map((n) => ({ ...n, start: n.start + 2.4 }))
  const gain = (t: DemoEvent[]) => play(pcm, t).map((n) => n.leadRms)
  expect(gain([...run, ...second]).slice(0, 7)).toEqual(gain(run))
  run[3]!.expression = undefined
  const before = gain(run)
  run[5]!.expression!.levels.fill(0.08)
  expect(gain(run).slice(0, 3)).toEqual(before.slice(0, 3))
  for (const n of run) if (n.expression) n.expression.levels.fill(1)
  expect(prepareMix(run, pcm)).toBeUndefined()
  const plain = phrase()
  for (const n of plain) n.expression!.levels.fill(1)
  expect(new Set(gain(plain)).size).toBe(1)
  expect(prepareMix(plain)).toBeUndefined()
})

it('连续同键按元音明暗区分触弦，不改变力度或把轻重传过休止', () => {
  const track = phrase().slice(0, 2)
  const [a, b] = track.map((n) => n.expression!)
  a!.levels.fill(1)
  b!.levels.fill(1)
  a!.brightness!.fill(12)
  b!.brightness!.fill(68)
  const pcm = bed()
  const original = structuredClone(track)
  for (const tone of [
    'piano',
    'epiano',
    'acoustic',
    'electric',
    'bass',
    'harp',
    'guzheng',
    'box',
    'marimba',
    'vibraphone',
  ] as const) {
    const notes = play(pcm, track, tone)
    const soft = notes[0]!,
      clear = notes[1]!
    expect(soft.contour!.warmth!, tone).toBeGreaterThan(clear.contour!.warmth! + 0.18)
    expect(soft.leadRms).toBe(clear.leadRms)
    expect(soft.velocity).toBe(clear.velocity)
    expect(soft.tone).toBe(clear.tone)
    expect(play(pcm, track, tone, 0.75, 0.06)[1]!.contour!.warmth).toBe(clear.contour!.warmth)
  }
  expect(track).toEqual(original)
  const first = () => play(pcm, track)[0]!.contour!.warmth
  track[1]!.start += 0.08
  const isolated = first()
  b!.brightness!.fill(8)
  expect(first()).toBe(isolated)
  track[1]!.start -= 0.08
  b!.brightness!.fill(68)
  b!.levels.fill(0.1)
  expect(first()).toBe(isolated)
  track[1]!.expression = undefined
  expect(first()).toBe(isolated)
})

it('句首和连击已有的轻触不重复收弱，明确的弱起仍然轻带', () => {
  const track = phrase()
  for (const [i, note] of track.entries()) {
    note.midi = 60 + (i % 2)
    note.expression!.levels.fill(1)
  }
  track[0]!.velocity -= 4
  track[3]!.midi = track[2]!.midi
  track[3]!.velocity -= 4
  track[5]!.expression!.pianoAccentDb = 0.8
  const pcm = bed()
  const levels = () => play(pcm, track).map((n) => 20 * Math.log10(n.leadRms!))
  const full = levels()
  for (const [i, j] of [
    [0, 1],
    [3, 2],
  ] as const) {
    expect(Math.abs(full[i]! - full[j]!)).toBeLessThan(0.3)
    track[i]!.expression!.levels.fill(0.55, 0, 14)
    expect(levels()[i]!).toBeLessThan(full[i]! - 1.4)
    track[i]!.expression!.levels.fill(1)
  }
})

it('重音接近混音上限时提前留出空间，连续渐强仍能分出层次', () => {
  const track = phrase()
  for (const [i, n] of track.entries()) {
    n.velocity = 78 + i * 2
    n.expression!.pianoAccentDb = i * 0.2
    n.expression!.levels.fill(1)
  }
  const notes = play(bed(8200), track)
  expect(notes.at(-1)!.leadRms).toBeLessThanOrEqual(0.18)
  const end = notes.slice(-4).map((n) => 20 * Math.log10(n.leadRms!))
  for (let i = 1; i < end.length; i++) expect(end[i]! - end[i - 1]!).toBeGreaterThan(0.15)
})

it('同键快唱已有极短空隙且实测制音过多时，钢琴略晚抬指，不移动字头或覆盖真气口', () => {
  function playPair(damp: number, dip = 6, gap = 0.014, key = 60, tone: Tone = 'piano', speed = 1) {
    const pair = phrase().slice(0, 2)
    pair[1]!.midi = key
    pair[1]!.start = pair[0]!.seconds + gap
    pair[0]!.expression!.pianoDampDb = damp
    pair[0]!.expression!.pianoDipDb = dip
    return play(bed(), pair, tone, speed)
  }
  for (const speed of [0.5, 1, 1.5]) {
    const first = playPair(0, 6, 0.014, 60, 'piano', speed),
      second = playPair(-2.5, 6, 0.014, 60, 'piano', speed)
    const times = (events: typeof first) => events.map((n) => [n.at, n.duration, n.midi])
    expect(times(second)).toEqual(times(first))
    const diff = first[0]!.contour!.before - second[0]!.contour!.before
    expect(diff).toBeGreaterThan(0.003)
    expect(diff).toBeLessThanOrEqual(0.009001)
    expect(second[0]!.contour!.before).toBeGreaterThanOrEqual(0)
  }
  for (const [dip, gap, key, tone] of [
    [6, 0, 60, 'piano'],
    [11, 0.014, 60, 'piano'],
    [6, 0.03, 60, 'piano'],
    [6, 0.014, 61, 'piano'],
    [6, 0.014, 60, 'acoustic'],
  ] as const) {
    const before = (damp: number) => playPair(damp, dip, gap, key, tone)[0]!.contour!.before
    expect(before(-2.5)).toBe(before(0))
    expect(before(2.5)).toBe(before(0))
  }
})
