import { afterEach, expect, it, vi } from 'vitest'
import { createNative } from '../electron/renderer/audio'
import { backingLevel, phraseTarget, prepareMix } from '../electron/renderer/demoMix'
import type { Command, Studio } from '../electron/host/bridge'
import { toneLabels, type Tone } from '../src/piano/timbres'
import type { DemoEvent } from '../src/library/phrasing'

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

function play(samples: DataView, run: DemoEvent[], tone: Tone = 'piano') {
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
  const track = engine.prepareDemo(run, 1)
  for (const [i, n] of track.entries()) engine.playDemo(track, i, n.start)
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
