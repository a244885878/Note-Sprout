import { afterEach, expect, test, vi } from 'vitest'
import { timbres } from '../src/piano/timbres'
import { demoTrack } from '../src/library/phrasing'
import { compileScore } from '../src/library/score'
import { createPlayback } from '../src/piano/playback'
import { createSynth, type Tone } from '../src/piano/sound'

function param() {
  return {
    value: 0,
    setValueAtTime: vi.fn(),
    linearRampToValueAtTime: vi.fn(),
    exponentialRampToValueAtTime: vi.fn(),
    setTargetAtTime: vi.fn(),
    cancelScheduledValues: vi.fn(),
  }
}

const connect = <T>(node: T) => node
const oscillator = () => ({
  frequency: param(),
  start: vi.fn(),
  stop: vi.fn(),
  setPeriodicWave: vi.fn(),
  connect,
})

function instrument(tone: Tone, sampled = false) {
  const nodes: ReturnType<typeof oscillator>[] = []
  const gains: ReturnType<typeof param>[] = []
  const rates: ReturnType<typeof param>[] = []
  const context = {
    createBufferSource: sampled
      ? () => {
          const node = oscillator()
          nodes.push(node)
          const playbackRate = param()
          rates.push(playbackRate)
          return Object.assign(node, { playbackRate })
        }
      : undefined,
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    createBiquadFilter: () => ({ frequency: param(), connect }),
    createDynamicsCompressor: () => ({ connect }),
    createBuffer: () => ({ getChannelData: () => new Float32Array(8) }),
    createPeriodicWave: vi.fn(),
    createGain() {
      const gain = param()
      gains.push(gain)
      return { gain, connect }
    },
    createOscillator() {
      const node = oscillator()
      nodes.push(node)
      return node
    },
  }
  vi.stubGlobal('AudioContext', function () {
    return context
  })
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  vi.stubGlobal('cancelAnimationFrame', vi.fn())
  return { nodes, gains, context, rates, synth: createSynth(tone) }
}
afterEach(() => vi.unstubAllGlobals())

test.each([0.5, 1, 1.25])('%s 倍速下相邻音和短换气共用声源，完整休止和大跳重新起音', (speed) => {
  const { nodes, gains, synth } = instrument('cello')
  const track = demoTrack([
    [0, 200, 60, 74],
    [200, 400, 62, 82],
    [490, 640, 62, 80],
    [810, 1030, 65, 80],
    [1030, 1210, 77, 80],
  ])
  track.forEach((note, i) => synth.playDemo(track, i, note.start / speed, 0, speed))
  expect(nodes).toHaveLength(3)
  expect(nodes[0]!.start).toHaveBeenCalledExactlyOnceWith(0)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.64 / speed + 0.065))
  expect(nodes[1]!.start).toHaveBeenCalledExactlyOnceWith(0.81 / speed)
  expect(gains[1]!.cancelScheduledValues).toHaveBeenCalledTimes(2)
})

test('音高与力度按原声帧同步，半速续播从相邻两帧之间插值，不叠加固定颤音', () => {
  const { nodes, gains, synth } = instrument('saxophone')
  const track = demoTrack(
    [[0, 320, 69, 80]],
    [{ step: 0.08, cents: [-50, 50, 0, 60], levels: [0.6, 1.1, 1, 1.2] }],
  )
  synth.playDemo(track, 0, 2, 0.04, 0.5)
  expect(nodes).toHaveLength(1)
  const hz = nodes[0]!.frequency
  expect(hz.setValueAtTime).toHaveBeenCalledWith(440, 2)
  expect(hz.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(440 * 2 ** (50 / 1200)),
    expect.closeTo(2.08),
  )
  expect(gains[1]!.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(timbres.saxophone.gain * 1.1),
    expect.closeTo(2.08),
  )
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(2.625))
})

test('变速时持续音从当前帧改排，不重击，暂停、继续和停止时不留下旧声部', () => {
  const { nodes, context, synth } = instrument('violin')
  const score = compileScore(
    [
      [
        [60, null, null, null, 62, null, null, null],
        [80, 80],
      ],
    ],
    120,
    [
      [0, 400, 60, 80],
      [400, 800, 62, 80],
    ],
  )
  const player = createPlayback('demo', 0, 1, synth, vi.fn(), score)
  expect(nodes).toHaveLength(1)
  context.currentTime = 0.13
  player.setSpeed(0.5)
  expect(nodes).toHaveLength(1)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.795))
  context.currentTime = 0.33
  player.pause()
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.375))
  context.currentTime = 1
  player.resume()
  expect(nodes).toHaveLength(2)
  expect(nodes[1]!.start).toHaveBeenCalledExactlyOnceWith(1)
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(expect.closeTo(2.265))
  context.currentTime = 1.1
  player.stop()
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.145))
})

test('更换音色只重排未来音，键盘保留独立起音', () => {
  const { nodes, context, synth } = instrument('clarinet')
  const track = demoTrack([
    [0, 200, 60, 80],
    [200, 400, 62, 80],
    [400, 600, 64, 80],
  ])
  track.forEach((note, i) => synth.playDemo(track, i, note.start))
  context.currentTime = 0.1
  synth.changeTone('piano')
  expect(nodes).toHaveLength(3)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.245))
  expect(nodes[1]!.start).toHaveBeenCalledExactlyOnceWith(0.2)
  expect(nodes[2]!.start).toHaveBeenCalledExactlyOnceWith(0.4)
})

test('分轨萨克斯采样按原调播放，连续的音符复用气柱，播放预排补偿处理延时', () => {
  const { nodes, rates, synth } = instrument('saxophone', true)
  const curve = { step: 0.01, levels: Array<number>(20).fill(1), cents: Array<number>(20).fill(0) }
  const track = demoTrack(
    [
      [0, 200, 57, 80],
      [200, 400, 60, 80],
    ],
    [curve, curve],
  )
  synth.playDemo(track, 0, 1)
  synth.playDemo(track, 1, 1.2)
  const ahead = 0.006 + 64 / 44100
  expect(nodes).toHaveLength(1)
  expect(rates[0]!.setValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(220 / 240, 5),
    expect.closeTo(1 - ahead, 5),
  )
  expect(rates[0]!.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(261.6256 / 240, 4),
    expect.closeTo(1.4 - ahead, 5),
  )
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.465 - ahead, 5))
})
