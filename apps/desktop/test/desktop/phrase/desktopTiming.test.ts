import { afterEach, expect, it, vi } from 'vitest'
import { createNative } from '../../../electron/renderer/playback/audio'
import { activateShape, encoded } from '../../../electron/renderer/playback/performance'
import type { Studio, Command } from '../../../electron/host/bridge'
import type { DemoEvent } from '../../../src/library/score/phrasing'
import type { Tone } from '../../../src/piano/tones/timbres'
import { createPlayback } from '../../../src/piano/session/playback'
import { original } from '../../../src/piano/demo/demo'

function setup(tone: Tone = 'piano', vocal = true) {
  vi.stubGlobal('AudioContext', class {})
  let now = 0
  const commands: Command[] = []
  const engine = createNative(
    { send: (c: Command) => commands.push(c), time: () => now, load() {} } as unknown as Studio,
    tone,
  )
  const player = { paused: true, pause() {} } as HTMLAudioElement
  engine.beginTake()
  engine.nativeBand(player, 0.25, undefined, vocal)
  return {
    engine,
    commands,
    advance: (t: number) => {
      now = t
    },
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  activateShape()
})

// 两个固定测试音，交界前后的滑动时长为 60 ms。正负方向都要处理。
function transition(center = 0, delta = 2): DemoEvent[] {
  return [0, 1].map((side) => ({
    midi: 60 + delta * side,
    start: 0.2 + side * 0.2,
    seconds: 0.2,
    velocity: 68,
    expression: {
      backingDb: -20,
      step: 0.01,
      levels: Array(20).fill(1),
      brightness: Array(20).fill(40),
      pianoDipDb: 0,
      cents: Array.from({ length: 20 }, (_, i) => {
        const t = side * 200 + i * 10 + 5 - 200
        return Math.round(100 * delta * (Math.max(0, Math.min(1, (t - center) / 60 + 0.5)) - side))
      }),
    },
  }))
}

it('只在可靠的滑音交界调整同一对音，保留总长和谱面，向上向下都能对齐', () => {
  for (const delta of [2, -2, 1, -4]) {
    for (const center of [-34, 34]) {
      const track = transition(center, delta)
      const src = structuredClone(track)
      const { engine } = setup()
      const [l, r] = engine.prepareDemo(track, 1)
      expect(l!.start).toBe(track[0]!.start)
      expect(l!.start + l!.seconds).toBeCloseTo(r!.start, 7)
      expect(r!.start + r!.seconds).toBeCloseTo(0.6, 7)
      expect(r!.start).toBeCloseTo(0.4 + center / 1000 - 0.005, 2)
      expect([l!.midi, r!.midi]).toEqual([60, 60 + delta])
      expect(track).toEqual(src)
    }
  }
})

it('换气、休止、同音、手改、低精度、单帧跳音和显式试用维持原时钟', () => {
  for (const modify of [
    ([a]: DemoEvent[]) => {
      a!.expression!.pianoDipDb = 10
    },
    ([, b]: DemoEvent[]) => {
      b!.start += 0.04
    },
    ([, b]: DemoEvent[]) => {
      b!.midi = 60
    },
    ([a]: DemoEvent[]) => {
      a!.expression = undefined
    },
    ([a]: DemoEvent[]) => {
      a!.expression!.step = 0.08
    },
    ([a]: DemoEvent[]) => {
      a!.expression!.levels.fill(0.15)
    },
    ([a, b]: DemoEvent[]) => {
      a!.expression!.cents.fill(0)
      a!.expression!.cents[16] = 120
      b!.expression!.cents.fill(0)
    },
    (t: DemoEvent[]) =>
      activateShape({ mode: 'dynamics', line: encoded(t), plan: new Int32Array(8) }),
  ]) {
    const t = transition(-24)
    modify(t)
    expect(setup().engine.prepareDemo(t, 1)).toEqual(t)
  }
  const track = transition(27)
  expect(setup('piano', false).engine.prepareDemo(track, 1)).toEqual(track)
})

it('按音色和播放速度补偿交接，暂停、变速与移调重新排入同一条演奏时间线', () => {
  vi.stubEnv('MODE', 'desktop')
  vi.stubGlobal('requestAnimationFrame', () => 1)
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  const { engine, commands, advance } = setup('violin')
  const track = transition(-20)
  const { start } = engine.prepareDemo(track, 1)[1]!
  expect(start).toBeLessThan(setup().engine.prepareDemo(track, 1)[1]!.start)
  expect(start).toBeLessThan(engine.prepareDemo(track, 0.5)[1]!.start)
  const play = createPlayback('demo', 0, 1, engine, vi.fn(), { ...original, demo: track })
  const strikes = () => commands.flatMap((c) => (c.type === 'strike' ? [c.note] : []))
  expect(strikes()).toHaveLength(2)
  const first = strikes()[1]!
  expect(first.at).toBeCloseTo(0.03 + start, 6)
  advance(first.at + 0.006)
  play.setSpeed(0.75)
  expect(strikes()).toHaveLength(2)
  expect(commands.at(-1)).toMatchObject({ type: 'retime', id: first.id })
  play.pause()
  play.resume()
  expect(strikes().at(-1)!.midi).toBe(62)
  expect(strikes().at(-1)!.offset).toBeCloseTo(0.006 / 0.75, 6)
  play.retune({ ...original, demo: track.map((n) => ({ ...n, midi: n.midi + 1 })) })
  expect(strikes().at(-1)!.midi).toBe(63)
  expect(strikes().at(-1)!.offset).toBeGreaterThan(0)
  play.stop()
})

it('衔接低谷越深，钢琴所需的提前量越短。弦乐保留交叉淡化的时间', () => {
  const linked = transition(-12)
  const dipped = structuredClone(linked)
  dipped[0]!.expression!.pianoDipDb = 4.5
  const { engine } = setup()
  const first = engine.prepareDemo(linked, 1)[1]!.start
  expect(engine.prepareDemo(dipped, 1)[1]!.start - first).toBeGreaterThan(0.003)
  engine.changeTone('violin')
  expect(engine.prepareDemo(linked, 1)[1]!.start).toEqual(engine.prepareDemo(dipped, 1)[1]!.start)
})

it('余响长的金属音色提前交接，曲线在边界突变时只给部分补偿', () => {
  const track = transition(0)
  const at = (tone: Tone) => setup(tone).engine.prepareDemo(track, 1)[1]!.start
  expect(at('vibraphone')).toBeLessThan(at('box'))
  expect(at('box')).toBeLessThan(at('piano'))
  const connected = at('violin')
  track[0]!.expression!.cents.fill(30, 18)
  track[1]!.expression!.cents.fill(-30, 0, 2)
  expect(at('violin')).toBeGreaterThan(connected + 0.004)
})
