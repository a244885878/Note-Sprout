import { afterEach, expect, test, vi } from 'vitest'
import { zoneFor } from '../src/piano/instrument'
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
  detune: param(),
  start: vi.fn(),
  stop: vi.fn(),
  setPeriodicWave: vi.fn(),
  connect,
})

function instrument(tone: Tone) {
  const nodes: ReturnType<typeof oscillator>[] = []
  const gains: ReturnType<typeof param>[] = []
  const rates: ReturnType<typeof param>[] = []
  const context = {
    createBufferSource: () => {
      const node = oscillator()
      nodes.push(node)
      const playbackRate = param()
      rates.push(playbackRate)
      return Object.assign(node, { playbackRate })
    },
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    createBiquadFilter: () => ({ frequency: param(), Q: param(), connect }),
    createWaveShaper: () => ({ connect }),
    createDynamicsCompressor: () => ({
      connect,
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    }),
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
  expect(nodes[0]!.start).toHaveBeenCalledExactlyOnceWith(0, 0)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.64 / speed + 0.065))
  expect(nodes[1]!.start).toHaveBeenCalledExactlyOnceWith(0.81 / speed, 0)
  expect(gains[2]!.cancelScheduledValues).toHaveBeenCalledTimes(2)
})

test('音高与力度按原声帧同步，半速续播从相邻两帧之间插值，不叠加固定颤音', () => {
  const { nodes, rates, gains, synth } = instrument('saxophone')
  const track = demoTrack(
    [[0, 320, 69, 80]],
    [{ step: 0.08, cents: [-50, 50, 0, 60], levels: [0.6, 1.1, 1, 1.2] }],
  )
  synth.playDemo(track, 0, 2, 0.04, 0.5)
  expect(nodes).toHaveLength(1)
  const hz = rates[0]!
  const unit = zoneFor('saxophone', 69)[1]
  expect(hz.setValueAtTime).toHaveBeenCalledWith(440 / unit, 2)
  expect(hz.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo((440 / unit) * 2 ** (50 / 1200)),
    expect.closeTo(2.08),
  )
  expect(gains[2]!.linearRampToValueAtTime).toHaveBeenCalledWith(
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
  expect(nodes[1]!.start).toHaveBeenCalledExactlyOnceWith(1, expect.any(Number))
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
  expect(nodes).toHaveLength(4)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.245))
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(0.1)
  expect(nodes[2]!.start).toHaveBeenCalledExactlyOnceWith(0.2, 0)
  expect(nodes[3]!.start).toHaveBeenCalledExactlyOnceWith(0.4, 0)
})

test('分轨萨克斯采样按原调播放，连续的音符复用气柱，播放预排补偿处理延时', () => {
  const { nodes, rates, synth } = instrument('saxophone')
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
  const ahead = 0.006 + 64 / 44100 - 0.003
  expect(nodes).toHaveLength(1)
  expect(rates[0]!.setValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(220 / zoneFor('saxophone', 57)[1], 5),
    expect.closeTo(1 - ahead, 5),
  )
  expect(rates[0]!.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(261.6256 / zoneFor('saxophone', 57)[1], 4),
    expect.closeTo(1.4 - ahead, 5),
  )
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.465 - ahead, 5))
})

test('手弹持续音只跟随本键曲线，提早松开时不触发下一音', () => {
  const { nodes, context, rates, synth } = instrument('saxophone')
  const curve = { step: 0.01, cents: [0, 22, 38, 0], levels: [1, 1, 1, 1] }
  const lift = synth.playKey(57, 80, curve, 0.5)
  expect(rates[0]!.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo((220 * 2 ** (38 / 1200)) / zoneFor('saxophone', 57)[1]),
    0.04,
  )
  context.currentTime = 0.05
  lift()
  expect(nodes).toHaveLength(1)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.095))
})

test('短促分轨音避开簧片噪声，大跳时前一音迅速收尾，最后一音自然释放', () => {
  const { nodes, gains, synth } = instrument('saxophone')
  const curve = { step: 0.01, levels: Array<number>(20).fill(1), cents: Array<number>(20).fill(0) }
  const track = demoTrack(
    [
      [0, 200, 57, 80],
      [200, 400, 69, 80],
    ],
    [curve, curve],
  )
  synth.playDemo(track, 0, 1)
  synth.playDemo(track, 1, 1.2)
  const ahead = 0.006 + 64 / 44100 - 0.003
  expect(nodes[0]!.start).toHaveBeenCalledWith(expect.closeTo(1 - ahead, 5), 0.055)
  expect(gains[2]!.linearRampToValueAtTime).toHaveBeenLastCalledWith(
    0,
    expect.closeTo(1.212 - ahead, 5),
  )
  expect(gains[4]!.linearRampToValueAtTime).toHaveBeenLastCalledWith(
    0,
    expect.closeTo(1.465 - ahead, 5),
  )
})

test('人声转钢琴时示范与跟弹使用相同的峰值余量，自由弹奏保留本来力度', () => {
  const { gains, synth } = instrument('piano')
  const curve = { step: 0.01, levels: Array<number>(20).fill(1), cents: Array<number>(20).fill(0) }
  const track = demoTrack([[0, 200, 60, 80]], [curve])
  synth.playDemo(track, 0, 1)
  synth.playKey(60, 80, curve)
  synth.playKey(60, 80)
  synth.playKey(61, 80, undefined, 1, true)
  const peaks = [2, 4, 6, 8].map((i) => gains[i]!.linearRampToValueAtTime.mock.calls[0]![0])
  expect(peaks[0]).toBe(peaks[1])
  expect(peaks[0]).toBe(peaks[3])
  expect(peaks[0]).toBeLessThan(peaks[2])
  expect(peaks[2]).toBe(timbres.piano.gain)
})

const pianoCurve = {
  step: 0.01,
  levels: Array<number>(20).fill(1),
  cents: Array<number>(20).fill(0),
}

test.each([
  [240, 61, 1, 0.04],
  [240, 62, 1, 0.052],
  [240, 62, 0.5, 0.104],
  [240, 64, 1, 0.112],
  [200, 60, 1, -0.04],
  [240, 60, 1, 0],
  [330, 60, 1, 0.09],
  [350, 62, 1, 0.162],
  [410, 62, 1, 0],
])(
  '人声钢琴按下一音 %i ms、MIDI %i、%s 倍速衔接，重奏和换气不踏延音',
  (next, midi, speed, ring) => {
    const { synth, nodes } = instrument('piano')
    const track = demoTrack(
      [
        [0, 200, 60, 80],
        [next, next + 200, midi, 80],
      ],
      [pianoCurve, pianoCurve],
    )
    synth.playDemo(track, 0, 1, 0, speed)
    expect(nodes).toHaveLength(1)
    expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1 + 0.2 / speed + ring + 0.3, 5))
  },
)

test('人声钢琴变速仅调整制音时刻，续播从音身淡入，不再敲击琴槌', () => {
  const { synth, context, nodes, gains } = instrument('piano')
  const score = compileScore(
    [[[60, null, null, null, null, null, null, null], [80]]],
    120,
    [[0, 200, 60, 80]],
    [pianoCurve],
  )
  const player = createPlayback('demo', 0, 1, synth, vi.fn(), score)
  context.currentTime = 0.08
  player.setSpeed(0.5)
  expect(nodes).toHaveLength(1)
  expect(nodes[0]!.start).toHaveBeenCalledExactlyOnceWith(0.03, 0)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.08 + 0.15 / 0.5 + 0.3, 5))
  context.currentTime = 0.18
  player.pause()
  context.currentTime = 1
  player.resume()
  expect(nodes).toHaveLength(2)
  expect(nodes[1]!.start.mock.calls[0]![1]).toBeGreaterThan(0.045)
  expect(gains[4]!.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(timbres.piano.gain * 0.52),
    expect.closeTo(1.01, 5),
  )
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1 + 0.1 / 0.5 + 0.3, 5))
  player.stop()
})
