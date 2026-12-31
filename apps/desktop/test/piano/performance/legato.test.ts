import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { loadSamples } from '../sound/grand'
import {
  hammerGain,
  leadGain,
  pedalGain,
  sustainGain,
  zoneFor,
} from '../../../src/piano/tones/instrument'
import { timbres } from '../../../src/piano/tones/timbres'
import { demoTrack } from '../../../src/library/score/phrasing'
import { readExpression } from '../../../src/library/score/expression'
import { compileScore, type ScoreData } from '../../../src/library/score/score'
import { createPlayback } from '../../../src/piano/session/playback'
import { performanceVolume } from '../../../src/piano/sound/volume'
import { createSynth, type Tone } from '../../../src/piano/sound/sound'
import { phraseRoom } from '../../../src/piano/sound/room'
import {
  breathLift,
  pianoContour,
  pianoEnding,
  pianoJoin,
  pianoLink,
  vocalTouch,
} from '../../../src/piano/demo/vocalPiano'

beforeAll(loadSamples)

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

test.each(['lead', 'pedal', 'vocal'] as const)(
  '钢琴 %s 只保留高通后的短反射，声卡切换不改变中音区的强弱',
  (mode) => {
    function response(sampleRate: number) {
      const channels: Float32Array[] = []
      const context = {
        sampleRate,
        createGain: () => ({ connect }),
        createConvolver: () => ({ connect }),
        createBuffer: (_count: number, length: number) => ({
          getChannelData: (channel: number) => (channels[channel] = new Float32Array(length)),
        }),
      }
      phraseRoom(context as unknown as AudioContext, {} as AudioNode, mode)
      return channels
        .map((data) => {
          expect(data.slice(0, Math.floor(sampleRate * 0.015)).every((v) => v === 0)).toBe(true)
          expect(Math.abs(data.reduce((sum, v) => sum + v, 0))).toBeLessThan(0.001)
          return [165, 233, 262, 330, 440, 880].map((hz) => {
            let real = 0,
              imag = 0
            for (let i = 0; i < data.length; i++) {
              const phase = (2 * Math.PI * hz * i) / sampleRate
              real += data[i]! * Math.cos(phase)
              imag += data[i]! * Math.sin(phase)
            }
            return Math.hypot(real, imag)
          })
        })
        .flat()
    }
    const reference = response(48000)
    expect(reference).toHaveLength(12)
    expect(Math.max(...reference)).toBeGreaterThan(0.05)
    response(44100).forEach((v, i) => expect(Math.abs(v - reference[i]!)).toBeLessThan(0.001))
  },
)

const oscillator = () => ({
  frequency: param(),
  detune: param(),
  start: vi.fn(),
  stop: vi.fn(),
  setPeriodicWave: vi.fn(),
  connect,
})

function instrument(tone: Tone, realSamples = false) {
  const nodes: ReturnType<typeof oscillator>[] = []
  const gains: ReturnType<typeof param>[] = []
  const rates: ReturnType<typeof param>[] = []
  const filters: ReturnType<typeof param>[] = []
  const equalizers: { type: string; gain: ReturnType<typeof param> }[] = []
  const limiter = { connect, curve: new Float32Array() }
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
    createBiquadFilter() {
      const frequency = param()
      filters.push(frequency)
      const filter = {
        context: this,
        frequency,
        Q: param(),
        gain: param(),
        type: 'lowpass',
        connect,
      }
      equalizers.push(filter)
      return filter
    },
    createWaveShaper: () => limiter,
    createDynamicsCompressor: () => ({
      connect,
      disconnect: vi.fn(),
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    }),
    createBuffer(channels: number, frames: number, sampleRate: number) {
      if (!realSamples) return { getChannelData: () => new Float32Array(8) }
      const pcm = Array.from({ length: channels }, () => new Float32Array(frames))
      return {
        numberOfChannels: channels,
        sampleRate,
        duration: frames / sampleRate,
        getChannelData: (ch: number) => pcm[ch]!,
      }
    },
    createPeriodicWave: vi.fn(),
    createGain() {
      const gain = param()
      gains.push(gain)
      return { gain, connect, disconnect: vi.fn() }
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
  const synth = createSynth(tone)
  // 单独记录合奏时压缩前后的增益，单键包络仍按原顺序检查。
  const drive = gains.splice(1, 1)[0]!
  const lead = gains.splice(1, 1)[0]!
  gains.splice(1, 1) // 主奏限幅前的输入余量
  return { nodes, gains, filters, equalizers, context, rates, limiter, synth, drive, lead }
}
afterEach(() => vi.unstubAllGlobals())

test('相同波峰下保留自然衰减的琴槌，只压低过强的高音尖峰', () => {
  function sample(attack: number) {
    const pcm = new Float32Array(4800).fill(0.14)
    pcm.fill(attack, 0, 1440)
    pcm[720] = 0.55
    return { getChannelData: () => pcm }
  }
  const warm = sample(0.17)
  const sharp = sample(0.38)
  expect(hammerGain(warm)).toBe(1)
  expect(hammerGain(sharp)).toBeCloseTo(0.4 / 0.55)
  expect(leadGain(warm)).toBeLessThan(1)
  expect(hammerGain(warm)).toBe(1)
  const tiny = { getChannelData: () => new Float32Array([0.8, 0]) }
  expect(hammerGain(tiny)).toBeCloseTo(0.5)
})

test('弹唱踏板保留高音区轻重，音身补偿与主旋律各自限幅', () => {
  const sample = { getChannelData: () => new Float32Array(4800).fill(0.08) }
  const loud = pedalGain(sample, 84, 80)
  expect(loud).toBeCloseTo(1.08 * 1.28)
  expect(leadGain(sample)).toBeCloseTo(1.12)
  expect(pedalGain(sample, 84, 35)).toBeLessThan(pedalGain(sample, 60, 35))
  expect(pedalGain(sample, 60, 35)).toBeLessThan(loud)
  expect(pedalGain(sample, 40, 35)).toBe(loud)
  expect(pedalGain(sample, 84, 80)).toBe(loud)
})

test.each([0.5, 1, 1.5])('弹唱 %s 倍速下短按和示范在同一刻收起跨小节的踏板', (speed) => {
  const { synth, gains, nodes, context } = instrument('piano')
  const pedal = { seconds: 0.25, lift: 0.89 }
  synth.play(84, 0, 3, 45, pedal.seconds / speed, pedal.lift / speed)
  const lift = synth.playKey(84, 45, undefined, speed, false, pedal)
  expect(gains[2]!.linearRampToValueAtTime.mock.calls[0]).toEqual(
    gains[4]!.linearRampToValueAtTime.mock.calls[0],
  )
  context.currentTime = 0.15 / speed
  lift()
  expect(gains[4]!.cancelScheduledValues).toHaveBeenCalledWith(context.currentTime)
  expect(gains[5]!.setTargetAtTime).not.toHaveBeenCalled()
  const end = (pedal.seconds + pedal.lift) / speed + 0.24
  for (const node of nodes) expect(node.stop).toHaveBeenLastCalledWith(expect.closeTo(end))
  for (const envelope of [gains[2]!, gains[4]!])
    expect(envelope.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(
      0.00001,
      expect.closeTo(end),
    )
  context.currentTime += 0.1
  synth.releasePedal()
  expect(gains[5]!.setTargetAtTime).toHaveBeenCalledWith(0, context.currentTime, 0.006)
  expect(gains[3]!.setTargetAtTime).not.toHaveBeenCalled()
})

test('弹唱误触长音不会自动奏满，按过换踏板位置也不会多拖一拍', () => {
  const { synth, nodes, context } = instrument('piano')
  const short = synth.playKey(60, 68, undefined, 1, false, { seconds: 1.4, lift: 0.3 })
  context.currentTime = 0.1
  short()
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.1 + 0.22 + 0.3 + 0.24))
  const long = synth.playKey(64, 68, undefined, 1, false, { seconds: 0.3, lift: 0.3 })
  context.currentTime = 1.6
  long()
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.6 + 0.24))
})

test('弹唱长音按六成时值能托到换气，抢先弹邻音会提早制音', () => {
  const { synth, nodes, context, gains } = instrument('piano')
  const pedal = { seconds: 1.1, lift: 0.27 }
  const lift = synth.playKey(60, 68, undefined, 1, false, pedal)
  context.currentTime = 0.66
  lift()
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.1 + 0.27 + 0.24))
  context.currentTime = 0.8
  synth.playKey(61, 68, undefined, 1, false, pedal)
  expect(gains[3]!.setTargetAtTime).toHaveBeenCalledWith(0, expect.closeTo(0.845), 0.022)
})

test('弹唱松键后同键再击只收自己的弦，切音色收掉其余踏板且不截断手指', () => {
  const { synth, context, gains } = instrument('piano')
  const key = (midi: number) =>
    synth.playKey(midi, 70, undefined, 1, false, { seconds: 0.2, lift: 0.8 })
  const first = key(60)
  const other = key(64)
  key(67)
  context.currentTime = 0.2
  first()
  other()
  context.currentTime = 0.4
  synth.playKey(60)
  expect(gains[3]!.setTargetAtTime).toHaveBeenCalledWith(0, 0.4, 0.004)
  expect(gains[5]!.setTargetAtTime).not.toHaveBeenCalled()
  synth.changeTone('guzheng')
  synth.releasePedal()
  expect(gains[3]!.setTargetAtTime).toHaveBeenCalledTimes(1)
  expect(gains[5]!.setTargetAtTime).toHaveBeenCalledExactlyOnceWith(0, 0.4, 0.006)
  expect(gains[7]!.setTargetAtTime).not.toHaveBeenCalled()
})

test('只托住衰减过快的钢琴采样，保留自然回落且限制补偿幅度', () => {
  function sample(tail: number) {
    const pcm = new Float32Array(24000).fill(0.5)
    pcm.fill(tail, 12000)
    return { getChannelData: () => pcm }
  }
  expect(sustainGain(sample(0.3), 0.9)).toBe(1)
  expect(sustainGain(sample(0.1), 0.9)).toBeCloseTo(Math.sqrt(2.5))
  expect(sustainGain(sample(0.005), 0.9)).toBe(2.8)
  expect(sustainGain(sample(0.005), 1.1)).toBe(1)
  expect(sustainGain(sample(0.005), 0.1)).toBe(1)
})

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
  // 变速后第一音延长到 0.73 秒，第二音也在新的预排窗口内。
  // 它们共用一根弦，最后的停声时间应覆盖两音和释放尾声。
  expect(nodes[0]!.stop).toHaveBeenCalledWith(expect.closeTo(0.795))
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.595))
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

test('人声主奏关闭自动力度仍用实录，固定力度不带谱面滑音、重音或踏板', () => {
  const { synth, context, nodes, rates } = instrument('piano')
  const plain = { step: 0.01, levels: [1], cents: [0], brightness: [50], backingDb: -28 }
  const release = synth.playKey(60, undefined, undefined, 1, true, { fixedGrand: true })
  context.currentTime = 0.15
  release()
  synth.playKey(60, 80, plain, 1, true)
  synth.playKey(60, 80, undefined, 1, true)
  expect(nodes).toHaveLength(3)
  expect(rates[0]!.value).toBeCloseTo(rates[1]!.value, 6)
  expect(rates[0]!.value).not.toBeCloseTo(rates[2]!.value, 6)
  // 实录琴键本身有细微的调音校准，只允许与原采样相同的校准。
  const offsets = nodes.map((node) =>
    node.detune.linearRampToValueAtTime.mock.calls.map(([cents]) => cents),
  )
  expect(offsets[0]).toEqual(offsets[1])
  expect(nodes[0]!.stop).toHaveBeenCalled()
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

const instrumentalAhead = 0.013

function repeatedGrand(next: number, gap: number) {
  const { nodes, context, synth } = instrument('piano', true)
  const curve = {
    step: 0.01,
    levels: Array(30).fill(1),
    cents: Array(30).fill(0),
    brightness: Array(30).fill(40),
    backingDb: -31,
    pianoDipDb: 0,
  }
  const score = compileScore(
    [
      [
        [60, null, null, null, 62, null, null, null],
        [80, 80],
      ],
    ],
    120,
    [
      [0, 300, 60, 50],
      [300 + gap, 600 + gap, next, 50],
      [600 + gap, 900 + gap, next, 50],
    ],
    [curve, curve, curve],
  )
  synth.beginTake(score.demo, new DataView(new ArrayBuffer(22050 * 4 * 2)))
  return { nodes, context, synth, score }
}

test('变速撤销预排的同键时，下一击仍对齐正在发声的琴弦', () => {
  const reference = repeatedGrand(60, 0)
  const track = reference.score.demo!
  reference.synth.playDemo(track, 0, 0.03)
  reference.synth.playDemo(track, 1, 0.38)
  const shift = reference.nodes[1]!.start.mock.calls[0]![1]
  expect(shift).toBeGreaterThan(0)
  const { nodes, context, synth, score } = repeatedGrand(60, 0)
  const player = createPlayback('demo', 0, 1, synth, vi.fn(), score)
  context.currentTime = 0.18
  player.setSpeed(0.75)
  expect(nodes[0]!.start).toHaveBeenCalledExactlyOnceWith(0.03, 0)
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(0.18)
  expect(nodes[2]!.stop).toHaveBeenLastCalledWith(0.18)
  expect(nodes[3]!.start).toHaveBeenCalledExactlyOnceWith(expect.closeTo(0.38), shift)
  player.stop()
})

test('半速暂停能收掉跨过气隙、仍在制音的上一根弦', () => {
  const { nodes, context, synth, score } = repeatedGrand(62, 100)
  const player = createPlayback('demo', 0, 0.5, synth, vi.fn(), score)
  context.currentTime = 1.35
  const stop = nodes[0]!.stop
  expect(stop.mock.calls.at(-1)![0]).toBeGreaterThan(context.currentTime + 0.045)
  vi.mocked(requestAnimationFrame).mock.calls.at(-1)![0](0)
  player.pause()
  expect(stop).toHaveBeenLastCalledWith(expect.closeTo(1.395))
  player.stop()
})

test('同一乐句的连续触键只放缓琴槌，手弹与示范同拍，续播跳过字头', () => {
  const curve = { ...pianoCurve, brightness: Array(20).fill(40), backingDb: -26, pianoDipDb: 1 }
  const track = demoTrack(
    [
      [0, 200, 60, 77],
      [200, 400, 60, 64],
      [400, 600, 62, 60],
      [850, 1050, 62, 60],
    ],
    [curve, curve, curve, curve],
  )
  const pcm = new DataView(new ArrayBuffer(22050 * 4 * 2))
  const { synth, nodes, rates, equalizers } = instrument('piano')
  synth.beginTake(track, pcm)
  const note = track[1]!
  synth.playDemo(track, 1, 1)
  synth.playKey(note.midi, note.velocity, note.expression, 1, true, { note, next: track[2] })
  synth.playDemo(track, 2, 2)
  synth.playDemo(track, 3, 3)
  synth.playDemo(track, 1, 4, 0.09)
  const shaded = equalizers.filter((eq) => eq.type === 'highshelf')
  expect(shaded).toHaveLength(3)
  const [db, at] = shaded[0]!.gain.setValueAtTime.mock.calls[0]!
  expect(db).toBeLessThan(-1)
  expect(at).toBe(1)
  expect(shaded[1]!.gain.setValueAtTime).toHaveBeenCalledWith(db, 0)
  expect(shaded[2]!.gain.setValueAtTime).toHaveBeenCalledWith(expect.any(Number), 2)
  expect(shaded[0]!.gain.linearRampToValueAtTime).toHaveBeenCalledWith(0, expect.closeTo(1.06))
  expect(nodes).toHaveLength(5)
  expect(nodes[0]!.start).toHaveBeenCalledExactlyOnceWith(1, 0)
  expect(nodes[1]!.start).toHaveBeenCalledExactlyOnceWith(0, 0)
  expect(rates[0]!.value).toBe(rates[1]!.value)
  expect(nodes[4]!.start).toHaveBeenCalledWith(4, expect.any(Number))
  expect(nodes[4]!.start.mock.calls[0]![1]).toBeGreaterThan(0)
})

test('同谱同伴奏重播复用触键计划，换谱或换伴奏时重新测量', () => {
  const track = demoTrack(
    [[0, 200, 60, 65]],
    [{ ...pianoCurve, brightness: Array(20).fill(35), backingDb: -26 }],
  )
  const samples = new DataView(new ArrayBuffer(22050 * 4))
  const { synth } = instrument('piano')
  const read = vi.spyOn(samples, 'getInt16')
  synth.beginTake(track, samples)
  expect(read).toHaveBeenCalled()
  read.mockClear()
  synth.beginTake(track, samples)
  expect(read).not.toHaveBeenCalled()
  synth.beginTake([...track], samples)
  expect(read).toHaveBeenCalled()
  const next = new DataView(samples.buffer.slice(0))
  const readOther = vi.spyOn(next, 'getInt16')
  synth.beginTake(track, next)
  expect(readOther).toHaveBeenCalled()
})

test('有伴奏的连奏续播时只接回音身，同一时刻换成安静伴奏后重新判断', () => {
  const curve = { ...pianoCurve, brightness: Array(20).fill(40), backingDb: -24, pianoDipDb: 0 }
  const track = demoTrack(
    [
      [0, 200, 60, 66],
      [200, 400, 60, 46],
    ],
    [curve, curve],
  )
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  for (let i = 4410; i < 6900; i++) {
    const sample = Math.round(2200 * Math.sin((2 * Math.PI * i * 1800) / 22050))
    pcm.setInt16(4 * i, sample, true)
    pcm.setInt16(4 * i + 2, sample, true)
  }
  const { synth, equalizers } = instrument('piano')
  synth.beginTake(track, pcm)
  synth.playDemo(track, 1, 1)
  synth.playDemo(track, 1, 2, 0.085)
  synth.beginTake(track, new DataView(new ArrayBuffer(pcm.byteLength)))
  synth.playDemo(track, 1, 3)
  const shelves = equalizers.filter((eq) => eq.type === 'highshelf')
  expect(shelves).toHaveLength(3)
  const [attack, resumed, quiet] = shelves
  expect(attack!.gain.value).toBeGreaterThan(0)
  expect(attack!.gain.setValueAtTime.mock.calls[0]![0]).toBeLessThan(attack!.gain.value)
  expect(resumed!.gain.value).toBe(attack!.gain.value)
  expect(resumed!.gain.setValueAtTime).not.toHaveBeenCalled()
  expect(resumed!.gain.linearRampToValueAtTime).not.toHaveBeenCalled()
  expect(quiet!.gain.value).toBe(0)
})

test('伴奏只在落键附近较响时让钢琴泛音透出，切歌、关闭自动力度和器乐谱不沿用', () => {
  const curve = { ...pianoCurve, brightness: Array(20).fill(40), backingDb: -23 }
  const track = demoTrack(
    [
      [0, 200, 60, 56],
      [800, 1000, 60, 56],
    ],
    [curve, curve],
  )
  const pcm = new DataView(new ArrayBuffer(22050 * 4))
  for (let i = 0; i < 2400; i++) {
    const sample = Math.round(11000 * Math.sin((2 * Math.PI * i * 1800) / 22050))
    pcm.setInt16(4 * i, sample, true)
    pcm.setInt16(4 * i + 2, -sample, true)
  }
  const before = pcm.buffer.slice(0)
  const { synth, equalizers, nodes, rates } = instrument('piano')
  synth.beginTake(track, pcm)
  synth.playDemo(track, 0, 1)
  synth.playDemo(track, 1, 1.8)
  synth.playKey(60, 56, undefined, 1, true, { fixedGrand: true })
  synth.playDemo(track, 0, 2, 0, 1, true)
  synth.beginTake()
  synth.playDemo(track, 0, 3)
  const shelves = equalizers.filter((eq) => eq.type === 'highshelf')
  // 器乐谱原有的基础钢琴会收一点高频，不能额外套上分轨主奏的滤波。
  expect(shelves).toHaveLength(2)
  expect(shelves[0]!.gain.value).toBeGreaterThan(0)
  expect(shelves[0]!.gain.value).toBeLessThanOrEqual(9.5)
  expect(shelves[1]!.gain.value).toBeLessThan(0)
  expect(shelves[1]!.gain.setValueAtTime).not.toHaveBeenCalled()
  expect(nodes).toHaveLength(5)
  expect(rates[0]!.value).toBe(rates[4]!.value)
  expect(pcm.buffer).toEqual(before)
})

test('钢琴主奏、弹唱和手弹各保留一次落键，踏板不再叠加第二层低通', () => {
  const expression = { ...pianoCurve, brightness: Array<number>(20).fill(40), backingDb: -22 }
  const track = demoTrack([[0, 200, 60, 80]], [expression])
  const { synth, filters, rates, nodes } = instrument('piano')
  synth.playDemo(track, 0, 0)
  synth.playKey(60, 80, expression, 1, true, { note: track[0]!, next: undefined })
  synth.play(60, 1, 1, 65, 0.25, 0.4)
  synth.playKey(60, 65, undefined, 1, false, { seconds: 0.25, lift: 0.4 })
  expect(nodes).toHaveLength(4)
  expect(filters).toHaveLength(4)
  expect(filters[0]!.value).toBeGreaterThan(5300)
  expect(filters[0]!.value).toBe(filters[1]!.value)
  expect(rates[0]!.value).toBe(rates[1]!.value)
  expect(filters[2]!.value).toBeGreaterThan(3000)
  expect(filters[2]!.value).toBe(filters[3]!.value)
})

test('指弹和器乐主奏在轻触时仍保留手弹的音头，跟弹与示范亮度一致', () => {
  const { synth, filters, nodes } = instrument('piano')
  const track = demoTrack([[0, 220, 60, 48]])
  synth.playKey(60, 48)
  synth.playDemo(track, 0, 1, 0, 1, true, true)
  synth.playDemo(track, 0, 2, 0, 1, true)
  synth.playKey(60, 48, undefined, 1, true)
  expect(nodes).toHaveLength(4)
  const [free, solo, lead, hand] = filters
  expect(solo!.value).toBeGreaterThan(free!.value * 0.85)
  expect(solo!.value).toBeLessThan(free!.value)
  expect(lead!.value).toBe(solo!.value)
  expect(hand!.value).toBe(lead!.value)
})

test('实录音域外的备用钢琴保留手弹的高频，跟弹与示范仍随元音变暗', () => {
  const color = (brightness: number) => {
    const { synth, filters, equalizers } = instrument('piano')
    const curve = { ...pianoCurve, brightness: Array<number>(20).fill(brightness), backingDb: -23 }
    const track = demoTrack([[0, 200, 84, 80]], [curve])
    synth.playKey(84, 80)
    synth.playDemo(track, 0, 1)
    synth.playKey(84, 80, track[0]!.expression)
    const [free, demo, pressed] = filters.filter((_, i) => equalizers[i]!.type === 'lowpass')
    expect(demo!.value).toBeGreaterThan(free!.value * 0.6)
    expect(demo!.value).toBeLessThan(free!.value)
    expect(pressed!.value).toBe(demo!.value)
    const shelf = equalizers.find((f) => f.type === 'highshelf')!
    expect(shelf.gain.value).toBeGreaterThan(-1.6)
    expect(shelf.gain.value).toBeLessThan(0)
    return demo!.value
  }
  expect(color(60)).toBeGreaterThan(color(24))
})

test('分轨人声轻拨时跟弹和示范一致，保持原键力度及普通谱的手弹音色', () => {
  const expression = { ...pianoCurve, brightness: Array<number>(20).fill(45), backingDb: -22 }
  const track = demoTrack([[0, 200, 60, 55]], [expression])
  const { synth, filters, gains, rates } = instrument('acoustic')
  synth.playDemo(track, 0, 0)
  synth.playKey(60, 55, expression)
  synth.playDemo([{ ...track[0]!, expression: undefined }], 0, 0)
  synth.playKey(60, 55)
  expect(filters[0]!.value).toBe(filters[1]!.value)
  expect(filters[2]!.value).toBe(filters[3]!.value)
  expect(filters[0]!.value).toBeGreaterThan(filters[2]!.value)
  expect(rates.every((r) => r.value === rates[0]!.value)).toBe(true)
  const peak = gains[2]!.linearRampToValueAtTime.mock.calls[0]![0]
  expect(peak).toBeGreaterThan(0)
  for (const index of [4, 6, 8])
    expect(gains[index]!.linearRampToValueAtTime.mock.calls[0]![0]).toBe(peak)
})

test('快句以实际间隔、换气和原唱轻重分组，不影响慢音、器乐和手动改写的键', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(40), backingDb: -26 }
  const keys = [70, 72, 58, 80, 69, 68].map((v, i): [number, number, number, number] => [
    i * 200,
    i * 200 + 200,
    60,
    v,
  ])
  const line = demoTrack(
    keys,
    keys.map(() => curve),
  )
  expect(line.map((n) => n.velocity)).toEqual(keys.map((n) => n[3]))
  expect(line[2]!.run!.weight).toBeLessThan(line[3]!.run!.weight)
  expect(line[2]!.run!.linked).toBeCloseTo(1)
  expect(line[0]!.run!.linked).toBe(0)
  expect(pianoJoin(line[2]!, line[3], true).run).toBeUndefined()
  expect(demoTrack(keys).some((n) => n.run)).toBe(false)
  const edited = demoTrack(
    keys,
    keys.map((_, i) => (i === 2 ? undefined : curve)),
  )
  expect(edited[1]!.run).toBeUndefined()
  expect(edited[3]!.run?.linked).toBe(0)
  const spaced = demoTrack(
    keys.map(([s, t, k, v]) => [s * 2, t + s, k, v]),
    keys.map(() => curve),
  )
  expect(spaced.some((n) => n.run)).toBe(false)
})

test('不足 110 毫秒的弱字跟随元音收尾，重新开口时不额外制音', () => {
  const curve = {
    step: 0.01,
    cents: Array<number>(10).fill(0),
    brightness: Array<number>(10).fill(35),
    levels: [1, 1, 1, 1, 1, 1, 0.81, 0.57, 0.32, 0.22],
    backingDb: -26,
  }
  const notes = demoTrack(
    Array.from({ length: 6 }, (_, i) => [i * 100, i * 100 + 100, 60, 68]),
    Array(6).fill(curve),
  )
  const join = pianoJoin(notes[2]!, notes[3])
  const ending = pianoEnding(curve, join)!
  expect(ending.from).toBeGreaterThan(0)
  expect(ending.end).toBeGreaterThan(ending.from)
  expect(ending.end).toBeLessThan(0.1)
  expect(ending.gain).toBeLessThan(1)
  expect(
    pianoEnding({ ...curve, levels: [1, 1, 1, 1, 1, 1, 0.5, 0.2, 0.3, 0.94] }, join),
  ).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin(notes[2]!, notes[3], true))).toBeUndefined()
})

test('同键弱声连唱保留共鸣，先换气再发声仍抬指，低精度曲线按两端衔接', () => {
  const quiet = {
    ...pianoCurve,
    levels: Array<number>(20).fill(0.32),
    brightness: Array<number>(20).fill(30),
  }
  const breath = { ...quiet, levels: quiet.levels.slice().fill(0.09, 16, 19) }
  const next = { ...pianoCurve, levels: Array<number>(20).fill(0.87) }
  expect(pianoLink(quiet, next, true)).toBe(1)
  expect(pianoLink(breath, next, true)).toBeLessThan(0.3)
  expect(pianoLink(quiet, next, false)).toBeCloseTo(0.16 / 0.66)
  expect(pianoLink({ ...quiet, step: 0.04 }, next, true)).toBeCloseTo(0.16 / 0.66)
})

test('按有效元音决定明暗，忽略微弱辅音和后半段的噪声，密集伴奏里保留清晰度', () => {
  const dark = { ...pianoCurve, brightness: Array<number>(20).fill(20), backingDb: -32 }
  const open = { ...dark, brightness: Array<number>(20).fill(65) }
  const consonant = {
    ...dark,
    levels: [0.08, ...dark.levels.slice(1)],
    brightness: [100, ...dark.brightness.slice(1, 14), ...Array<number>(6).fill(100)],
  }
  const quiet = vocalTouch(dark, 74, 1, 0)!
  const bright = vocalTouch(open, 74, 1, 0)!
  expect(bright.cutoff).toBeGreaterThan(quiet.cutoff)
  expect(bright.gainDb).toBe(quiet.gainDb)
  expect(vocalTouch(consonant, 74, 1, 0)!.cutoff).toBeCloseTo(quiet.cutoff, -1)
  expect(vocalTouch({ ...dark, backingDb: -22 }, 74, 1, 0)!.cutoff).toBeGreaterThan(quiet.cutoff)
  expect(vocalTouch(pianoCurve, 74, 1, 0)).toBeUndefined()
  const muted = vocalTouch({ ...dark, backingDb: -22 }, 74, 1, 0)!
  const clear = vocalTouch({ ...open, backingDb: -22 }, 74, 1, 0)!
  expect(muted.filterTrimDb).toBeGreaterThan(0)
  expect(clear.filterTrimDb).toBeLessThan(0)
  expect(clear.gainDb).toBe(muted.gainDb)
  expect(quiet.filterTrimDb).toBeCloseTo(0)
})

test('短音按元音的起伏轻触或收声，连续同键只托住交界，保护器乐与低精度谱', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(40), backingDb: -23 }
  const left = { midi: 60, velocity: 67, start: 0, seconds: 0.2, expression: curve }
  const right = { ...left, start: 0.2 }
  const join = pianoJoin(left, right)
  const soft = { ...curve, levels: curve.levels.slice().fill(0.36, 0, 5) }
  const fade = { ...curve, levels: curve.levels.slice().fill(0.2, 13) }
  expect(pianoContour(curve, join)).toBeUndefined()
  expect(pianoContour(curve, pianoJoin(left))).toBeUndefined()
  expect(pianoContour(soft, pianoJoin(left, right, true))).toBeUndefined()
  expect(pianoContour({ ...soft, step: 0.04 }, join)).toBeUndefined()
  expect(pianoContour(soft, { ...join, seconds: 0.08 })).toBeUndefined()
  expect(pianoContour(soft, { ...join, seconds: 1 })).toBeUndefined()
  const points = pianoContour(soft, { ...join, dip: 0 })!
  expect(points[0]!.db).toBeLessThan(0)
  expect(points[1]!.db).toBeGreaterThan(0)
  expect(points[3]!.db).toBeGreaterThan(points[1]!.db)
  expect(points.at(-1)!.db).toBe(0)
  expect(pianoContour(curve, { ...join, dip: 10 })!.at(-1)!.db).toBeLessThan(0)
  expect(pianoContour(fade, pianoJoin(left))!.at(-1)!.db).toBeLessThan(-2)
})

test('分轨慢句只在元音相接时多托住衰减的音尾，气口和手工修改都断开', () => {
  function tail(seconds: number, dip: number, gap = 0, edited = false) {
    const levels = Array<number>(Math.round(seconds * 100)).fill(1)
    const curve = {
      step: 0.01,
      levels,
      cents: levels.map(() => 0),
      brightness: levels.map(() => 40),
      backingDb: -26,
      pianoDipDb: dip,
    }
    const note = { midi: 60, velocity: 68, start: 0, seconds, expression: curve }
    const next = { ...note, start: seconds + gap, expression: edited ? undefined : curve }
    return pianoContour(curve, pianoJoin(note, next))?.[3]?.db
  }
  expect(tail(0.62, 0)!).toBeGreaterThan(tail(0.19, 0)!)
  expect(tail(0.4, 10)!).toBeLessThan(0)
  expect(tail(0.62, 10)).toBeUndefined()
  expect(tail(0.62, 0, 0.2)).toBeUndefined()
  expect(tail(0.62, 0, 0, true)).toBeUndefined()
})

test('短音变速、从音身续播和照谱手弹沿用同一条力度曲线，源采样只触发一次', () => {
  const soft = {
    ...pianoCurve,
    levels: pianoCurve.levels.slice().fill(0.4, 0, 5),
    brightness: Array<number>(20).fill(44),
    backingDb: -21,
  }
  const track = demoTrack(
    [
      [0, 200, 60, 67],
      [200, 400, 60, 67],
    ],
    [soft, soft],
  )
  const play = instrument('piano')
  const release = play.synth.playDemo(track, 0, 1, 0, 0.5)
  const gain = play.gains[4]!
  expect(gain.setValueAtTime.mock.lastCall![0]).toBeLessThan(1)
  expect(gain.exponentialRampToValueAtTime.mock.calls[1]![1]).toBeCloseTo(1.16)
  release.retime!(1.1, 0.05, 1)
  const middle = gain.setValueAtTime.mock.lastCall![0]
  expect(gain.exponentialRampToValueAtTime.mock.calls[4]![1]).toBeCloseTo(1.13)
  expect(play.nodes).toHaveLength(1)
  const resumed = instrument('piano')
  resumed.synth.playDemo(track, 0, 1, 0.05, 1)
  expect(resumed.gains[4]!.setValueAtTime.mock.lastCall![0]).toBeCloseTo(middle)
  const hand = instrument('piano')
  hand.synth.playKey(60, 67, soft, 1, true, { note: track[0]!, next: track[1] })
  expect(hand.gains[4]!.setValueAtTime.mock.lastCall![0]).toBeCloseTo(
    gain.setValueAtTime.mock.calls[0]![0],
  )
  expect(hand.nodes).toHaveLength(1)
})

test('同键再击区分轻声和重音，换气、改谱、休止和器乐不继承前一击', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(43), backingDb: -21 }
  function track(velocity: number, dip = 0, start = 200, key = 60, edited = false) {
    return demoTrack(
      [
        [0, 200, 60, 70],
        [start, start + 200, key, velocity],
      ],
      [edited ? undefined : { ...curve, pianoDipDb: dip }, curve],
    )
  }
  const light = track(58)
  expect(light[1]!.repeatTouch!).toBeGreaterThan(track(85)[1]!.repeatTouch!)
  expect(track(58, 2)[1]!.repeatTouch).toBeCloseTo(light[1]!.repeatTouch! / 2)
  expect(track(58, 6)[1]!.repeatTouch).toBeUndefined()
  expect(track(58, 0, 230)[1]!.repeatTouch).toBeUndefined()
  expect(track(58, 0, 200, 62)[1]!.repeatTouch).toBeUndefined()
  expect(track(58, 0, 200, 60, true)[1]!.repeatTouch).toBeUndefined()
  expect(pianoJoin(light[1]!, undefined, true).repeatTouch).toBeUndefined()
  const demo = instrument('piano')
  demo.synth.playDemo(light, 1, 1)
  const hand = instrument('piano')
  hand.synth.playKey(60, 58, curve, 1, true, { note: light[1]!, next: undefined })
  expect(hand.rates[0]!.value).toBe(demo.rates[0]!.value)
  expect(hand.filters[0]!.value).toBe(demo.filters[0]!.value)
  expect(hand.filters[0]!.setValueAtTime).not.toHaveBeenCalled()
  expect(hand.nodes).toHaveLength(1)
})

test.each([0.01, 0.02])('同键再击按 %s 秒曲线提前放开已收声的元音，保留短凹口', (step) => {
  const n = Math.round(0.4 / step)
  const curve = {
    step,
    levels: Array<number>(n).fill(1),
    cents: Array<number>(n).fill(0),
    brightness: Array<number>(n).fill(42),
    backingDb: -26,
  }
  const weak = curve.levels.slice().fill(0.27, Math.round(0.28 / step))
  function pair(levels: number[], next = 60, start = 400, edited = false) {
    return demoTrack(
      [
        [0, 400, 60, 76],
        [start, start + 400, next, 64],
      ],
      [{ ...curve, levels }, edited ? undefined : curve],
    )
  }
  const [first, second] = pair(weak)
  const join = pianoJoin(first!, second)
  const end = pianoEnding(first!.expression!, join)!
  expect(end.early).toBe(true)
  expect(end.from).toBeGreaterThan(0.16)
  expect(end.end).toBeGreaterThan(end.from)
  expect(end.end).toBeLessThan(0.34)
  expect(end.gain).toBeGreaterThanOrEqual(10 ** (-12 / 20))
  expect(end.gain).toBeLessThan(0.65)
  expect(pianoJoin(first!, second, true).repeatRelease).toBeUndefined()
  expect(pair(weak.slice().fill(1, -2))[1]!.restrike?.release).toBeUndefined()
  expect(pair(curve.levels.slice().fill(0.2, -2))[1]!.restrike?.release).toBeUndefined()
  expect(pair(weak, 61)[1]!.restrike).toBeUndefined()
  expect(pair(weak, 60, 460)[1]!.restrike).toBeUndefined()
  expect(pair(weak, 60, 400, true)[1]!.restrike).toBeUndefined()
})

test('同键慢句区分提前收声、交界处换气和连续元音，保留换气里的余响', () => {
  function pair(quiet: number, pianoDipDb?: number) {
    const levels = Array<number>(40).fill(1)
    if (quiet) levels.fill(0.18, -quiet)
    else levels.fill(0.68, 25, 33)
    const curve = {
      levels,
      step: 0.01,
      brightness: levels.map(() => 40),
      cents: levels.map(() => 0),
      backingDb: -25,
      pianoDipDb,
    }
    const [a, b] = demoTrack(
      [
        [0, 400, 60, 74],
        [400, 800, 60, 64],
      ],
      [curve, curve],
    )
    const join = pianoJoin(a!, b)
    const end = pianoEnding(curve, join)
    return { join, end, points: pianoContour(curve, join, end) }
  }
  const connected = pair(0, 0)
  expect(connected.join.repeatCarry).toBe(1)
  expect(connected.points![2]!.db).toBeLessThan(connected.points![1]!.db)
  expect(connected.points![3]!.db).toBeGreaterThan(connected.points![1]!.db)
  expect(pair(0).join.repeatCarry).toBe(0)
  const late = pair(14, 6)
  expect(late.end!.end).toBeCloseTo(0.375)
  for (const early of [pair(14, 0), pair(14)]) {
    expect(early.join.repeatCarry).toBe(0)
    expect(early.end!.end).toBeLessThan(late.end!.end)
    expect(early.end!.from).toBeLessThan(early.end!.end)
    expect(early.end!.gain).toBeLessThan(pair(10, 0).end!.gain)
    expect(early.end!.gain).toBeGreaterThanOrEqual(10 ** (-16 / 20))
    expect(early.points![3]!.db + 20 * Math.log10(early.end!.gain)).toBeLessThan(0)
  }
})

test('同样长的辅音接在短元音后，额外制音更轻，保留当前琴音', () => {
  function damping(vowel: number) {
    const levels = [...Array<number>(vowel).fill(1), ...Array<number>(16).fill(0.2)]
    const duration = levels.length * 10
    const curve = {
      levels,
      step: 0.01,
      cents: levels.map(() => 0),
      brightness: levels.map(() => 45),
      backingDb: -25,
      pianoDipDb: 0,
    }
    const [first, second] = demoTrack(
      [
        [0, duration, 57, 56],
        [duration, 2 * duration, 57, 67],
      ],
      [curve, curve],
    )
    const join = pianoJoin(first!, second)
    const ending = pianoEnding(curve, join)!
    expect(ending.early).toBe(true)
    expect(ending.end).toBeGreaterThan(ending.from)
    return ending.gain
  }
  expect(damping(9)).toBeGreaterThan(damping(18))
})

test('同键重音后给弱音让位，短促换气保留音身，改谱后不沿用', () => {
  function pair(dip: number, velocity: number, edited = false) {
    const curve = {
      ...pianoCurve,
      brightness: Array<number>(20).fill(44),
      backingDb: -25,
      pianoDipDb: dip,
    }
    const [a, b] = demoTrack(
      [
        [0, 200, 60, 78],
        [200, 400, 60, velocity],
      ],
      [curve, edited ? undefined : curve],
    )
    const join = pianoJoin(a!, b)
    return { join, end: pianoEnding(curve, join) }
  }
  const soft = pair(6, 52)
  expect(soft.end!.gain).toBeLessThan(pair(6, 78).end!.gain)
  expect(soft.join.nextStrike!.softer).toBe(1)
  expect(pair(6, 52, true).join.nextStrike).toBeUndefined()
  const deep = pair(16, 78)
  expect(deep.end!.from).toBeGreaterThan(pair(10, 78).end!.from)
  expect(deep.end!.gain).toBeLessThan(pair(10, 78).end!.gain)
  expect(deep.end!.gain).toBeGreaterThan(0.14)
})

test('慢句仅在连续同键中间按力度方向拉开轻重，快句、长音和断开的乐句不加重', () => {
  function peak(velocity: number, next: number, ms = 400) {
    const levels = Array<number>(ms / 10).fill(1)
    const curve = {
      step: 0.01,
      levels,
      cents: levels.map(() => 0),
      brightness: levels.map(() => 40),
      backingDb: -26,
      pianoDipDb: 0,
    }
    const track = demoTrack(
      [
        [0, ms, 60, 68],
        [ms, 2 * ms, 60, velocity],
        [2 * ms, 3 * ms, next, 70],
      ],
      [curve, curve, curve],
    )
    const { synth, gains } = instrument('piano')
    synth.playDemo(track, 1, 1)
    return gains[2]!.linearRampToValueAtTime.mock.calls[0]![0]
  }
  expect(peak(78, 60)).toBeGreaterThan(peak(78, 62))
  expect(peak(58, 60)).toBeLessThan(peak(58, 62))
  for (const length of [200, 600]) expect(peak(78, 60, length)).toBeCloseTo(peak(78, 62, length), 6)
})

test('同键快句的轻重取自谱面，独立起播、变速和按键选择相同触点', () => {
  const curve = {
    ...pianoCurve,
    brightness: Array<number>(20).fill(43),
    backingDb: -27,
    pianoDipDb: 8,
  }
  const track = demoTrack(
    [
      [0, 200, 60, 76],
      [200, 400, 60, 62],
      [400, 600, 60, 78],
    ],
    [curve, curve, curve],
  )
  const note = track[1]!
  expect(note.restrike!.touch).toBeGreaterThan(track[2]!.restrike!.touch)
  expect(note.restrike!.quick).toBeCloseTo(1)
  expect(track[0]!.restrike).toBeUndefined()
  expect(pianoJoin(note, track[2], true).restrike).toBeUndefined()
  const demo = instrument('piano')
  const release = demo.synth.playDemo(track, 1, 1, 0, 0.5)
  const offset = demo.nodes[0]!.start.mock.calls[0]![1]
  // 换用较轻的录音，仍从琴槌的起点触弦，不能再从中间截取。
  expect(offset).toBe(0)
  expect(demo.nodes[0]!.start).toHaveBeenCalledWith(1, offset)
  release.retime!(1.18, 0.09, 1)
  expect(demo.nodes[0]!.start).toHaveBeenCalledTimes(1)
  const hand = instrument('piano')
  hand.synth.playKey(note.midi, note.velocity, curve, 1, true, { note, next: track[2] })
  expect(hand.nodes[0]!.start).toHaveBeenCalledWith(0, offset)
  expect(hand.rates[0]!.value).toBe(demo.rates[0]!.value)
  demo.synth.playDemo(track, 1, 2, 0.1)
  expect(demo.nodes[1]!.start.mock.calls[0]![1]).toBeGreaterThan(0.045)
  expect(demo.nodes).toHaveLength(2)
})

test('连唱从重转轻时放缓起音，手弹与示范不移拍也不多触发琴槌', () => {
  const curve = { ...pianoCurve, backingDb: -28, brightness: Array<number>(20).fill(45) }
  function line(velocity: number, gap = 0, dip = 0, tail = 1) {
    const first = { ...curve, pianoDipDb: dip, levels: curve.levels.slice().fill(tail, 15) }
    return demoTrack(
      [
        [0, 200, 60, 78],
        [200 + gap, 400 + gap, 62, velocity],
      ],
      [first, curve],
    )
  }
  const track = line(60)
  const note = track[1]!
  expect(note.legatoTouch!).toBeGreaterThan(line(85)[1]!.legatoTouch!)
  expect(line(60, 0, 8)[1]!.legatoTouch).toBeUndefined()
  expect(line(60, 0, 0, 0.1)[1]!.legatoTouch).toBeUndefined()
  expect(line(60, 80)[1]!.legatoTouch).toBeUndefined()
  expect(pianoJoin(note, undefined, true).legatoTouch).toBeUndefined()
  const demo = instrument('piano')
  demo.synth.playDemo(track, 1, 1)
  const hand = instrument('piano')
  hand.synth.playKey(note.midi, note.velocity, curve, 1, true, { note, next: undefined })
  const rise = demo.gains[2]!.linearRampToValueAtTime.mock.calls[0]![1] - 1
  const detached = instrument('piano')
  detached.synth.playDemo(line(60, 80), 1, 1)
  expect(rise).toBeGreaterThan(detached.gains[2]!.linearRampToValueAtTime.mock.calls[0]![1] - 1)
  expect(rise).toBeCloseTo(0.006, 5)
  expect(hand.gains[2]!.linearRampToValueAtTime.mock.calls[0]![1]).toBeCloseTo(rise)
  expect(demo.nodes).toHaveLength(1)
  expect(hand.nodes).toHaveLength(1)
  expect(demo.nodes[0]!.start).toHaveBeenCalledWith(1, 0)
  expect(hand.nodes[0]!.start).toHaveBeenCalledWith(0, 0)
})

test.each([0.01, 0.02])('步长 %s 秒时复核已提前收声的慢句，跳过短凹口和手工改写', (step) => {
  const levels = Array.from({ length: 0.4 / step }, (_, i) => (i * step < 0.28 ? 1 : 0.13))
  const curve = {
    step,
    levels,
    cents: levels.map(() => 0),
    brightness: levels.map(() => 45),
    backingDb: -26,
    pianoDipDb: 0,
  }
  const left = { midi: 60, velocity: 72, start: 0, seconds: 0.4, expression: curve }
  const right = { ...left, start: 0.4 }
  const join = pianoJoin(left, right)
  const release = pianoEnding(curve, join)!
  expect(release.early).toBe(true)
  expect(release.end).toBeLessThan(0.34)
  expect(release.gain).toBeLessThan(0.5)
  expect(release.gain).toBeGreaterThan(0.25)
  expect(pianoContour(curve, join, release)![3]!.db).toBeLessThan(pianoContour(curve, join)![3]!.db)
  const returnToVowel = { ...curve, levels: levels.slice().fill(1, -Math.round(0.04 / step)) }
  expect(pianoEnding(returnToVowel, join)?.early).toBeUndefined()
  expect(
    pianoEnding(curve, pianoJoin(left, { ...right, expression: undefined }))?.early,
  ).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin(left, { ...right, midi: 67 }))?.early).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin(left, right, true))?.early).toBeUndefined()
})

test.each([0.5, 1, 1.25])('速度 %s 时只在短气口提前制音，按键时值和乐队时间轴不变', (speed) => {
  const curve = { ...pianoCurve, backingDb: -27, brightness: Array<number>(20).fill(43) }
  const track = demoTrack(
    [
      [0, 200, 60, 69],
      [330, 530, 62, 66],
    ],
    [curve, curve],
  )
  const { synth, nodes, gains } = instrument('piano')
  synth.playDemo(track, 0, 1, 0, speed)
  const when = gains[2]!.setValueAtTime.mock.calls.at(-1)![1]
  expect(when).toBeCloseTo(1 + 0.33 / speed - 0.01 - breathLift(0.13, speed), 5)
  expect(when).toBeGreaterThan(1 + 0.2 / speed)
  const ring = Math.min(0.3, 0.208 / speed)
  expect(nodes[0]!.stop).toHaveBeenCalledWith(expect.closeTo(1 + 0.2 / speed + ring + 0.38, 5))
  expect(breathLift(0.13, speed)).toBeGreaterThan(0.04)
  for (const gap of [0, 0.05, 0.27, Infinity]) expect(breathLift(gap, speed)).toBe(0)
})

test('同键短音的制音时刻不会随一毫秒的气口差或伴奏强度突变', () => {
  function damp(gap: number, backingDb = -31) {
    const track = demoTrack(
      [
        [0, 200, 57, 70],
        [200, 400, 58, 70],
        [400, 520, 60, 70],
        [520 + gap, 720 + gap, 60, 70],
        [720 + gap, 920 + gap, 62, 70],
      ],
      [20, 20, 12, 20, 20].map((count) => ({
        step: 0.01,
        levels: Array<number>(count).fill(1),
        brightness: Array<number>(count).fill(38),
        cents: Array<number>(count).fill(0),
        backingDb,
        pianoDipDb: 0,
      })),
    )
    const { synth, gains } = instrument('piano')
    synth.beginTake(track, new DataView(new ArrayBuffer(22050 * 4 * 2)))
    synth.playDemo(track, 2, 1)
    return gains[2]!.setValueAtTime.mock.calls.at(-1)![1]
  }
  expect(Math.abs(damp(131) - damp(130))).toBeLessThan(0.005)
  expect(Math.abs(damp(130, -19) - damp(130, -20))).toBeLessThan(0.012)
  expect(damp(130, -31)).toBeLessThan(damp(130, -19))
})

test('短经过音在明确的气口略早抬指，连唱和句末休止保持原本的余响', () => {
  for (const speed of [0.5, 1, 1.25]) {
    expect(breathLift(0.12, speed, 0.108)).toBeGreaterThan(breathLift(0.12, speed, 0.2))
    expect(breathLift(0.12, speed, 0.3)).toBe(breathLift(0.12, speed))
    for (const gap of [0, 0.02, 0.07, 0.3, Infinity]) expect(breathLift(gap, speed, 0.1)).toBe(0)
  }
})

test('分轨的高频柔化保留轻声应答的明亮度，无伴奏的谱不做补偿', () => {
  const heard = (velocity: number, color: number, level: number, backingDb?: number) =>
    vocalTouch(
      {
        ...pianoCurve,
        levels: Array<number>(20).fill(level),
        brightness: Array<number>(20).fill(color),
        backingDb,
      },
      velocity,
      1,
      0,
    )!
  const reply = heard(32, 80, 1, -23)
  const loud = heard(81, 80, 1, -23)
  const soft = heard(32, 20, 1, -23)
  expect(reply.shelfDb).toBeGreaterThan(loud.shelfDb)
  expect(reply.shelfDb).toBeLessThan(0)
  expect(reply.gainDb - soft.gainDb).toBeCloseTo(1.6)
  expect(soft.gainDb).toBe(loud.gainDb)
  expect(heard(81, 80, 0.6, -23).gainDb).toBeLessThan(loud.gainDb)
  expect(heard(81, 80, 1.2, -23).gainDb).toBeGreaterThan(loud.gainDb)
  expect(heard(32, 80, 1, -32).shelfDb).toBeLessThan(0)
  expect(heard(32, 80, 1, -49).shelfDb).toBe(0)
  expect(heard(32, 80, 1).shelfDb).toBe(0)
  expect(heard(32, 80, 0.6).gainDb).toBe(heard(32, 80, 1.2).gainDb)
})

test('字头和元音相对强弱只控制一次触键，压缩曲线按时间取窗', () => {
  const touch = (step: number, level: number, color: number, duration = 0.2) => {
    const length = Math.round(duration / step)
    const head = Math.round(0.04 / step)
    const curve = {
      step,
      cents: Array<number>(length).fill(0),
      levels: Array<number>(length).fill(0.75).fill(level, 0, head),
      brightness: Array<number>(length).fill(40).fill(color, 0, head),
    }
    return vocalTouch(curve, 70, level, 0)!
  }
  const soft = touch(0.01, 0.35, 10)
  expect(soft.hammerDb).toBeCloseTo(-3.7)
  expect(soft.colorShift).toBeLessThan(0)
  expect(touch(0.02, 0.35, 10).hammerDb).toBeCloseTo(soft.hammerDb)
  expect(touch(0.02, 0.35, 10).colorShift).toBeCloseTo(soft.colorShift)
  expect(touch(0.01, 1.2, 80).hammerDb).toBeCloseTo(3)
  expect(touch(0.01, 1.2, 80).colorShift).toBeCloseTo(0.4)
  expect(touch(0.01, 0.08, 100).colorShift).toBeLessThan(0.01)
  for (const flat of [touch(0.04, 1, 15), touch(0.08, 1, 15), touch(0.01, 1, 15, 0.09)]) {
    expect(flat.hammerDb).toBe(0)
    expect(flat.colorShift).toBe(0)
  }
})

test('密集乐队里的弱音只收突出的槌声，明亮的元音和低精度谱不额外变暗', () => {
  const curve = {
    ...pianoCurve,
    backingDb: -21,
    levels: pianoCurve.levels.slice().fill(0.4, 5),
    brightness: Array<number>(20).fill(65).fill(12, 0, 4),
  }
  const soft = vocalTouch(curve, 55, 1, 0)!
  expect(soft.hammerTrimDb).toBeGreaterThan(0)
  expect(soft.hammerTrimDb).toBeLessThan(soft.hammerDb)
  expect(soft.headShade).toBeGreaterThan(soft.bodyShade)
  expect(vocalTouch(curve, 78, 1, 0)!.hammerTrimDb).toBe(0)
  expect(vocalTouch({ ...curve, backingDb: -35 }, 55, 1, 0)!.hammerTrimDb).toBe(0)
  expect(
    vocalTouch({ ...curve, brightness: curve.brightness.slice().fill(70) }, 55, 1, 0)!.bodyShade,
  ).toBe(0)
  for (const old of [
    { ...curve, step: 0.04 },
    { ...curve, backingDb: undefined },
  ]) {
    expect(vocalTouch(old, 55, 1, 0)).toMatchObject({ hammerTrimDb: 0, headShade: 0, bodyShade: 0 })
  }
})

test('同键的明暗变化不再扫动实录滤波器，示范、手弹和续播保留相同的琴键和音身', () => {
  function pair(light: number, edited = false) {
    const curve = {
      ...pianoCurve,
      brightness: Array<number>(20).fill(light),
      backingDb: -22,
      pianoDipDb: 2,
    }
    const track = demoTrack(
      [
        [0, 200, 60, 60],
        [200, 400, 60, 84],
      ],
      [edited ? undefined : curve, curve],
    )
    const player = instrument('piano')
    player.synth.playDemo(track, 1, 1)
    return { ...player, note: track[1]! }
  }
  const dark = pair(16),
    bright = pair(55)
  const body = dark.filters[0]!
  expect(body.value).toBe(bright.filters[0]!.value)
  expect(body.setValueAtTime).not.toHaveBeenCalled()
  expect(body.exponentialRampToValueAtTime).not.toHaveBeenCalled()
  expect(dark.rates[0]!.value).toBe(bright.rates[0]!.value)
  expect(pair(16, true).filters[0]!.value).toBe(pair(55, true).filters[0]!.value)
  dark.synth.playKey(60, 84, dark.note.expression, 1, true, { note: dark.note, next: undefined })
  expect(dark.filters[1]!.value).toBe(body.value)
  expect(dark.filters[1]!.setValueAtTime).not.toHaveBeenCalled()
  dark.synth.playDemo([dark.note], 0, 2, 0.1)
  expect(dark.filters[2]!.value).toBe(body.value)
  expect(dark.filters[2]!.setValueAtTime).not.toHaveBeenCalled()
  expect(dark.nodes).toHaveLength(3)
})

test.each([0.01, 0.02])(
  '同键中间音按 %s 秒元音曲线自然渐弱，快弹和断开的乐句保留原来的衔接',
  (step) => {
    function contour(ms: number, edited = false) {
      const count = ms / (step * 1000)
      const levels = Array<number>(count)
        .fill(1)
        .fill(0.55, Math.round(count * 0.4), Math.round(count * 0.65))
      const curve = {
        levels,
        step,
        brightness: levels.map(() => 35),
        cents: levels.map(() => 0),
        backingDb: -24,
        pianoDipDb: 0.5,
      }
      const [a, b, c] = demoTrack(
        [
          [0, ms, 62, 71],
          [ms, 2 * ms, 62, 76],
          [2 * ms, 3 * ms, 62, 66],
        ],
        [edited ? undefined : curve, curve, curve],
      )
      expect(pianoJoin(a!, b, true).nextStrike).toBeUndefined()
      return pianoContour(curve, pianoJoin(b!, c))!
    }
    const line = contour(400),
      isolated = contour(400, true)
    expect(line[2]!.db).toBeLessThan(line[1]!.db)
    expect(line[2]!.time).toBeGreaterThan(line[1]!.time)
    expect(line[2]!.time).toBeLessThan(line[3]!.time)
    expect(line.slice(0, 2)).toEqual(isolated.slice(0, 2))
    expect(line[4]!.db).toBeLessThan(isolated[3]!.db)
    expect(contour(200)).toEqual(contour(200, true))
  },
)

test('人声钢琴示范与手弹的弱起相同，长音中间续播不再敲一次琴槌', () => {
  const curve = {
    ...pianoCurve,
    levels: pianoCurve.levels.slice().fill(0.42, 0, 4),
    brightness: Array<number>(20).fill(55).fill(18, 0, 4),
  }
  const track = demoTrack([[0, 200, 60, 74]], [curve])
  const { synth, filters, gains, nodes } = instrument('piano')
  synth.playDemo(track, 0, 1)
  const strike = gains.at(-1)!.setValueAtTime.mock.calls[0]![0]
  expect(strike).toBeLessThan(1)
  synth.playKey(60, 74, curve)
  expect(gains.at(-1)!.setValueAtTime.mock.calls[0]![0]).toBe(strike)
  const [demo, pressed] = filters
  const head = demo!.setValueAtTime.mock.calls[0]![0]
  expect(head).toBeLessThan(demo!.value)
  expect(pressed!.setValueAtTime).toHaveBeenCalledWith(head, 0)
  expect(demo!.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(demo!.value, 1.15)
  synth.playDemo(track, 0, 2, 0.12)
  expect(filters[2]!.setValueAtTime).not.toHaveBeenCalled()
  expect(nodes[2]!.start.mock.calls[0]![1]).toBeGreaterThan(0)
  expect(nodes).toHaveLength(3)
})

test('长音滑到邻键的支撑随速度变化，暂停续播不叠加新音，收声优先', () => {
  const curve = {
    step: 0.01,
    cents: Array<number>(60).fill(0),
    levels: Array<number>(60).fill(1),
  }
  const landing = { ...pianoCurve, brightness: Array<number>(20).fill(40), pianoJoinDb: 4 }
  const track = demoTrack(
    [
      [0, 600, 60, 72],
      [600, 800, 62, 72],
    ],
    [curve, landing],
  )
  const left = track[0]!,
    right = track[1]!
  const join = pianoJoin(left, right)
  const gain = 10 ** (2 / 20)
  expect(pianoEnding(curve, join)?.gain).toBeCloseTo(gain)
  expect(pianoEnding(curve, pianoJoin(left, { ...right, start: 0.8 }))).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin(left, right, true))).toBeUndefined()
  const fading = { ...curve, levels: curve.levels.slice().fill(0.1, 41) }
  expect(pianoEnding(fading, join)?.gain).toBeLessThan(1)
  const { synth, gains, nodes } = instrument('piano')
  const release = synth.playDemo(track, 0, 1, 0, 0.5)
  const support = gains[4]!
  expect(support.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(gain, expect.closeTo(2.14))
  release.retime!(1.8, 0.4, 1)
  expect(support.cancelScheduledValues).toHaveBeenLastCalledWith(1.8)
  expect(support.setValueAtTime.mock.lastCall![0]).toBeGreaterThan(1)
  expect(support.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(gain, expect.closeTo(1.97))
  expect(nodes).toHaveLength(1)
})

test('人声同键连唱时轻抬指，真实停顿才额外收弦，变速续播仍在原字尾完成', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(44) }
  const held = { ...curve, levels: curve.levels.slice().fill(0.1, 17) }
  const track = demoTrack(
    [
      [0, 200, 60, 72],
      [200, 400, 60, 72],
    ],
    [{ ...curve, pianoDipDb: 18 }, curve],
  )
  const left = track[0]!,
    right = track[1]!
  const link = (pianoDipDb?: number) =>
    pianoJoin({ ...left, expression: { ...held, pianoDipDb } }, right).link
  expect(link(0)).toBeCloseTo(0.94)
  expect(link(12)).toBe(link())
  expect(link()).toBeLessThan(0.3)
  const join = pianoJoin(left, right)
  const gain = 10 ** (-4.2 / 20)
  expect(pianoEnding(curve, join)?.gain).toBeCloseTo(gain)
  expect(pianoEnding(curve, pianoJoin(left, right, true))).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin(left, { ...right, start: 0.24 }))).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin(left, { ...right, expression: undefined }))).toBeUndefined()
  expect(pianoEnding(curve, pianoJoin({ ...left, seconds: 0.095 }, right))).toBeUndefined()
  const { synth, gains, nodes } = instrument('piano')
  const release = synth.playDemo(track, 0, 1, 0, 0.5)
  const damper = gains[4]!
  expect(damper.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(gain, expect.closeTo(1.38))
  release.retime!(1.32, 0.16, 1)
  expect(damper.setValueAtTime.mock.lastCall![0]).toBeCloseTo(gain ** (1 / 3))
  expect(damper.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(gain, expect.closeTo(1.35))
  expect(nodes).toHaveLength(1)
})

test('分轨快句按实际收声深度抬指，保留连唱和换气，低精度与器乐不套用', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(44), backingDb: -23 }
  const left = { midi: 60, velocity: 67, start: 0, seconds: 0.2, expression: curve }
  const right = { ...left, start: 0.2, midi: 62 }
  function ending(pianoDipDb: number, midi = 62) {
    const note = { ...left, expression: { ...curve, pianoDipDb } }
    return pianoEnding(note.expression, pianoJoin(note, { ...right, midi }))
  }
  expect(ending(0)).toBeUndefined()
  for (const key of [60, 62, 67]) {
    expect(ending(11, key)!.gain).toBeLessThan(ending(6, key)!.gain)
    expect(ending(16, key)!.gain).toBeGreaterThan(0.2)
    expect(ending(11, key)!.from).toBeGreaterThanOrEqual(0.1)
    expect(ending(11, key)!.end).toBeLessThan(0.2)
  }
  const fade = { ...curve, levels: curve.levels.slice().fill(0.15, 16) }
  const pause = { ...right, start: 0.5 }
  const breath = pianoEnding(fade, pianoJoin(left, pause))!
  expect(breath.gain).toBeLessThan(0.5)
  expect(pianoEnding(fade, pianoJoin(left, pause, true))).toEqual(pianoEnding(fade))
  const coarse = { ...fade, step: 0.04, levels: [1, 1, 1, 1, 0.15] }
  expect(pianoEnding(coarse, pianoJoin(left, pause))).toEqual(pianoEnding(coarse))
})

test.each([0.01, 0.02])('步长 %s 秒的短元音不会被力度窗和制音连续压轻', (step) => {
  const levels = Array.from({ length: 0.16 / step }, (_, i) => (i * step < 0.08 ? 1.2 : 0.12))
  const curve = {
    step,
    levels,
    cents: levels.map(() => 0),
    brightness: levels.map(() => 45),
    backingDb: -30,
    pianoDipDb: 13,
  }
  const left = { midi: 60, velocity: 64, start: 0, seconds: 0.16, expression: curve }
  const right = { ...left, midi: 63, start: 0.16 }
  const join = pianoJoin(left, right)
  const calm = pianoJoin({ ...left, expression: { ...curve, levels: levels.map(() => 1) } }, right)
  expect(join.vowelDb).toBeGreaterThan(2)
  expect(join.vowelDb).toBeLessThanOrEqual(2.6)
  expect(calm.vowelDb).toBe(0)
  const eased = pianoEnding(curve, join)!
  const plain = pianoEnding(curve, calm)!
  expect(eased.gain).toBeGreaterThan(plain.gain)
  expect(eased.gain).toBeLessThanOrEqual(Math.sqrt(plain.gain))
  expect(eased.end).toBe(plain.end)
  expect(pianoJoin(left, right, true).vowelDb).toBe(0)
  expect(pianoJoin(left, { ...right, expression: undefined }).vowelDb).toBe(0)
  expect(pianoJoin(left, { ...right, start: 0.24 }).vowelDb).toBe(0)
  for (const change of [
    { pianoDipDb: 1 },
    { step: 0.04 },
    { backingDb: -20 },
    { backingDb: undefined },
  ])
    expect(pianoJoin({ ...left, expression: { ...curve, ...change } }, right).vowelDb).toBe(0)
})

test('级进只在收声处放轻，大跳只推迟抬指，旧谱与器乐保持原有时值', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(44) }
  function join(midi: number, pianoDipDb?: number, instrumental = false) {
    const note = {
      midi: 60,
      velocity: 70,
      start: 0,
      seconds: 0.2,
      expression: { ...curve, pianoDipDb },
    }
    return pianoJoin(note, { ...note, midi, start: 0.2, expression: curve }, instrumental)
  }
  expect(pianoEnding(curve, join(62, 0))).toBeUndefined()
  expect(pianoEnding(curve, join(62, 11))?.gain).toBeCloseTo(10 ** (-4.6 / 20))
  expect(pianoEnding(curve, join(67, 11))).toBeUndefined()
  expect(join(67, 0).leapLift).toBe(0)
  expect(join(67, 1.5).leapLift).toBeCloseTo(0.5)
  expect(join(67, 2.5).leapLift).toBe(1)
  expect(join(67).leapLift).toBe(1)
  expect(join(67, 0, true).leapLift).toBe(1)
  expect(join(67, 0).overlap).toBe(join(67).overlap)
})

test('三度换到弱音时缩短重叠，连续大跳在下一键起音后迅速收住原弦', () => {
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(52), pianoDipDb: 0 }
  const left = { start: 0, seconds: 0.2, velocity: 80, midi: 64, expression: curve }
  const right = { ...left, start: 0.2, seconds: 0.4, midi: 61 }
  expect(pianoJoin(left, right).overlap).toBeCloseTo(0.09)
  expect(pianoJoin(left, { ...right, velocity: 42 }).overlap).toBeCloseTo(0.052)
  expect(pianoJoin(left, right, true).overlap).toBeCloseTo(0.21)
  expect(pianoJoin(left, { ...right, expression: undefined }).overlap).toBeCloseTo(0.21)

  const track = demoTrack(
    [
      [0, 200, 64, 80],
      [200, 600, 57, 64],
    ],
    [
      curve,
      {
        ...curve,
        brightness: Array<number>(40).fill(52),
        cents: Array<number>(40).fill(0),
        levels: Array<number>(40).fill(1),
      },
    ],
  )
  const { synth, gains } = instrument('piano')
  synth.playDemo(track, 0, 1)
  const ramps = gains[2]!.exponentialRampToValueAtTime.mock.calls
  expect(ramps.at(-3)![1]).toBeCloseTo(1.233, 5)
  expect(ramps.at(-2)![0] / ramps.at(-3)![0]).toBeCloseTo(0.013 / 0.05)
})

test('读取转谱文件时限制钢琴衔接增益，忽略异常数值并保留人声曲线', () => {
  const sample = { ...pianoCurve, brightness: Array<number>(20).fill(44), backingDb: -20 }
  expect(readExpression({ ...sample, pianoJoinDb: 3.2 }, 200)?.pianoJoinDb).toBe(3.2)
  expect(readExpression({ ...sample, pianoAccentDb: -1.8 }, 200)?.pianoAccentDb).toBe(-1.8)
  for (const pianoDipDb of [0, 8.2, 30])
    expect(readExpression({ ...sample, pianoDipDb }, 200)?.pianoDipDb).toBe(pianoDipDb)
  for (const pianoDipDb of [Infinity, NaN, 31, -1, '2', null])
    expect(readExpression({ ...sample, pianoDipDb }, 200)).toEqual(sample)
  for (const pianoAccentDb of [Infinity, NaN, 1.9, -2, '1.5', null]) {
    expect(readExpression({ ...sample, pianoAccentDb }, 200)).toEqual(sample)
  }
  for (const pianoJoinDb of [Infinity, NaN, 5, -1, '1.5', null]) {
    expect(readExpression({ ...sample, pianoJoinDb }, 200)).toEqual(sample)
  }
})

test('长气口回看最后的元音，按原速时间收弦，跳到气口中途不会重新放大', () => {
  const curve = {
    step: 0.01,
    cents: Array<number>(60).fill(0),
    levels: Array<number>(60).fill(1).fill(0.12, 22),
  }
  const shape = pianoEnding(curve)!
  expect(shape.from).toBeGreaterThan(0.15)
  expect(shape.from).toBeLessThan(0.22)
  expect(shape.end).toBeLessThan(0.5)
  expect(shape.gain).toBeGreaterThan(0.4)
  expect(shape.gain).toBeLessThan(0.6)
  const { synth, gains, nodes } = instrument('piano')
  const track = demoTrack([[0, 600, 60, 72]], [curve])
  const release = synth.playDemo(track, 0, 1, 0.5)
  expect(gains[4]!.setValueAtTime).toHaveBeenLastCalledWith(shape.gain, 1)
  release.retime!(1.04, 0.54, 0.75)
  expect(gains[4]!.setValueAtTime).toHaveBeenLastCalledWith(shape.gain, 1.04)
  expect(gains[4]!.exponentialRampToValueAtTime).not.toHaveBeenCalled()
  expect(nodes).toHaveLength(1)
  const renewed = { ...curve, levels: curve.levels.slice().fill(1, 42) }
  expect(pianoEnding(renewed)).toBeUndefined()
})

test('独奏指弹示范单独校准钢琴响度，保留时值和其他音色', () => {
  function render(tone: Tone, picking: boolean) {
    const { synth, gains, nodes } = instrument(tone)
    const score: ScoreData = compileScore(
      [[[60, null, null, null, null, null, null, null], [80]]],
      120,
      [[0, 240, 60, 80]],
    )
    score.instrumental = true
    if (picking) score.picking = new Map()
    const player = createPlayback('demo', 0, 1, synth, vi.fn(), score)
    const gain = gains[2]!.linearRampToValueAtTime.mock.calls[0]![0]
    const start = nodes[0]!.start.mock.calls[0]
    const stop = nodes[0]!.stop.mock.calls[0]
    player.stop()
    return { gain, start, stop }
  }
  const solo = render('piano', true)
  const lead = render('piano', false)
  const difference = 20 * Math.log10(solo.gain / lead.gain)
  expect(difference).toBeGreaterThan(4.4)
  expect(difference).toBeLessThan(5)
  expect(solo.start).toEqual(lead.start)
  expect(solo.stop).toEqual(lead.stop)
  for (const tone of ['acoustic', 'epiano'] as const) {
    expect(render(tone, true)).toEqual(render(tone, false))
  }
})

test('器乐分轨的主奏与跟弹共用钢琴余量，短停顿不按歌声的辅音填满', () => {
  const { synth, nodes, gains } = instrument('piano')
  const score: ScoreData = compileScore(
    [
      [
        [60, 62, null, null, null, null, null, null],
        [80, 80],
      ],
    ],
    120,
    [
      [0, 150, 60, 80],
      [250, 400, 62, 80],
    ],
  )
  score.instrumental = true
  const player = createPlayback('demo', 0, 1, synth, vi.fn(), score)
  expect(nodes[0]!.start).toHaveBeenCalledWith(0.03 - instrumentalAhead, 0)
  expect(nodes[0]!.stop).toHaveBeenCalledWith(
    expect.closeTo(0.03 - instrumentalAhead + 0.15 + 0.38, 5),
  )
  synth.playKey(60, 80, undefined, 1, true)
  const gain = gains[2]!.linearRampToValueAtTime.mock.calls[0]![0]
  expect(gain).toBe(gains[6]!.linearRampToValueAtTime.mock.calls[0]![0])
  expect(gain).toBeLessThan(timbres.piano.gain)
  // 其它手写的无表情谱仍沿用自己的力度和起音。
  synth.playDemo(score.demo!, 0, 3)
  expect(nodes[3]!.start).toHaveBeenCalledWith(3, 0)
  expect(gains[8]!.linearRampToValueAtTime.mock.calls[0]![0]).toBe(timbres.piano.gain)
  player.stop()
})

test('唱到末尾才收轻的音按原唱比例收弦，变速和半途续播不再敲键', () => {
  const { synth, gains, nodes, rates } = instrument('piano')
  const curve = { ...pianoCurve, levels: pianoCurve.levels.slice().fill(0.25, 12) }
  const track = demoTrack([[0, 200, 60, 80]], [curve])
  const release = synth.playDemo(track, 0, 1)
  const ending = gains[4]!
  const gain = 1 - (0.72 - 0.25) * 0.8
  expect(ending.setValueAtTime).toHaveBeenCalledWith(1, expect.closeTo(1 + 0.095, 6))
  expect(ending.exponentialRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(gain, 6),
    expect.closeTo(1 + 0.2, 6),
  )
  release.retime!(1.15, 0.15, 0.5)
  expect(ending.cancelScheduledValues).toHaveBeenLastCalledWith(1.15)
  expect(ending.setValueAtTime).toHaveBeenLastCalledWith(
    expect.closeTo(gain ** (0.055 / 0.105), 6),
    1.15,
  )
  expect(ending.exponentialRampToValueAtTime).toHaveBeenLastCalledWith(
    expect.closeTo(gain, 6),
    expect.closeTo(1.25, 6),
  )
  expect(nodes).toHaveLength(1)
  synth.playDemo(track, 0, 2, 0.15)
  expect(gains[7]!.setValueAtTime).toHaveBeenLastCalledWith(
    expect.closeTo(gain ** (0.055 / 0.105), 6),
    2,
  )
  expect(nodes[1]!.start).toHaveBeenCalledWith(2, expect.closeTo(0.15 * rates[1]!.value, 6))
})

test('手弹按原唱收轻音尾但继续持键，颤音和短音不额外衰减', () => {
  const { synth, gains, nodes, context } = instrument('piano')
  const lift = synth.playKey(60, 80, {
    ...pianoCurve,
    levels: pianoCurve.levels.slice().fill(0.2, 12),
  })
  expect(gains[4]!.exponentialRampToValueAtTime).toHaveBeenCalledExactlyOnceWith(
    expect.any(Number),
    0.2,
  )
  context.currentTime = 0.5
  lift()
  expect(nodes[0]!.stop.mock.calls.at(-1)![0]).toBeGreaterThan(0.5)
  const initial = gains.length
  synth.playKey(61, 80, {
    ...pianoCurve,
    levels: pianoCurve.levels.map((_, i) => (i % 2 ? 0.2 : 1)),
  })
  synth.playKey(62, 80, { step: 0.01, levels: [1, 1, 0.15], cents: [0, 0, 0] })
  expect(gains.length - initial).toBe(4)
})

test('有伴奏的钢琴轻重随录音分段调整，示范和手弹共用限幅，未知响度仍按原力度', () => {
  const gain = (backingDb?: number, midi = 84) => {
    const { synth, gains, nodes, equalizers } = instrument('piano')
    // 用中性明暗隔离伴奏响度的作用，避免同时触发滤波补偿。
    const curve = { ...pianoCurve, brightness: Array<number>(20).fill(32), backingDb }
    const track = demoTrack([[0, 200, midi, 80]], [curve])
    synth.playDemo(track, 0, 1)
    const handEnvelope = gains.length
    synth.playKey(midi, 80, track[0]!.expression)
    const demo = gains[2]!.linearRampToValueAtTime.mock.calls[0]![0]
    expect(demo).toBe(gains[handEnvelope]!.linearRampToValueAtTime.mock.calls[0]![0])
    expect(nodes[0]!.start).toHaveBeenCalledWith(1, 0)
    expect(nodes[1]!.start).toHaveBeenCalledWith(0, 0)
    const shelves = equalizers.filter((filter) => filter.type === 'highshelf')
    expect(equalizers.some((filter) => filter.type === 'peaking')).toBe(false)
    if (midi === 84 && backingDb !== undefined && backingDb > -39 && backingDb <= 0) {
      expect(shelves).toHaveLength(2)
      expect(shelves[0]!.gain.value).toBeLessThan(0)
      expect(shelves[0]!.gain.value).toBe(shelves[1]!.gain.value)
    } else expect(shelves).toHaveLength(0)
    return demo
  }
  // 主奏钢琴保留三档原始泛音，不再叠加原音源的高频搁架。
  // 两种录音各自比较轻重，避免用不同采样的包络增益推断实际声压。
  const quiet = gain(-53, 60)
  expect(gain(-30, 60)).toBeGreaterThan(quiet)
  expect(gain(-27, 60)).toBeGreaterThan(gain(-30, 60))
  expect(gain(-16, 60)).toBeGreaterThan(gain(-27, 60))
  expect(gain(-16, 60)).toBeLessThan(1.8 * quiet)
  expect(gain(1, 60)).toBe(gain(undefined, 60))
  const plain = gain()
  expect(gain(-30)).toBeGreaterThan(plain)
  expect(gain(-27)).toBeGreaterThan(gain(-30))
  expect(gain(-16)).toBeGreaterThan(gain(-27))
  expect(gain(-16)).toBeLessThan(1.55 * plain)
  expect(gain(-53)).toBeLessThan(plain)
  expect(gain(-53)).toBeGreaterThan(0.8 * plain)
  expect(gain(1)).toBe(plain)
})

test('钢琴人声主线在压缩前留余量、压缩后补响度，示范和手动落键使用同一音高和补偿', () => {
  const { synth, drive, lead, rates } = instrument('piano')
  const curve = { ...pianoCurve, brightness: Array<number>(20).fill(45), backingDb: -21 }
  const track = demoTrack([[0, 200, 60, 80]], [curve])
  // 第一批预排早于界面切入合奏，启用时不要丢掉它。
  const stop = synth.playDemo(track, 0, 1)
  synth.setRecording(true)
  const gain = lead.setTargetAtTime
  const trim = drive.setTargetAtTime
  expect(trim).toHaveBeenCalledWith(expect.closeTo(10 ** (-4 / 20)), 1, 0.2)
  expect(gain).toHaveBeenCalledWith(expect.closeTo(10 ** (7.7 / 20)), 1, 0.2)
  expect(drive.cancelScheduledValues).not.toHaveBeenCalled()
  expect(lead.cancelScheduledValues).not.toHaveBeenCalled()
  stop()
  expect(drive.cancelScheduledValues).toHaveBeenLastCalledWith(1)
  expect(lead.cancelScheduledValues).toHaveBeenLastCalledWith(1)
  synth.playKey(60, 80, curve)
  expect(rates[0]!.value).toBe(rates[1]!.value)
  expect(trim).toHaveBeenLastCalledWith(expect.closeTo(10 ** (-4 / 20)), 0, 0.2)
  expect(gain).toHaveBeenLastCalledWith(expect.closeTo(10 ** (7.7 / 20)), 0, 0.2)
  synth.playKey(60, 80, { ...curve, backingDb: -48 })
  expect(gain).toHaveBeenLastCalledWith(expect.closeTo(10 ** (4.7 / 20)), 0, 0.2)
  synth.changeTone('violin')
  expect(trim).toHaveBeenLastCalledWith(1, 0, 0.015)
  expect(gain).toHaveBeenLastCalledWith(1, 0, 0.015)
  gain.mockClear()
  synth.playKey(60, 80, curve)
  expect(gain).not.toHaveBeenCalled()
})

test('关闭合奏清除后续补偿，弹唱、自由弹奏与无伴奏数据的乐谱保持原样', () => {
  const { synth, drive, lead } = instrument('piano')
  synth.setRecording(true)
  synth.playKey(60, 80, pianoCurve)
  synth.play(60, 0, 1, 80, 0.5, 0.2)
  expect(drive.setTargetAtTime).not.toHaveBeenCalled()
  expect(lead.setTargetAtTime).not.toHaveBeenCalled()
  synth.setRecording(false)
  expect(drive.cancelScheduledValues).toHaveBeenCalledWith(0)
  expect(lead.cancelScheduledValues).toHaveBeenCalledWith(0)
  lead.setTargetAtTime.mockClear()
  drive.setTargetAtTime.mockClear()
  synth.playKey(60, 80, { ...pianoCurve, brightness: Array(20).fill(45), backingDb: -21 })
  expect(lead.setTargetAtTime).not.toHaveBeenCalled()
  expect(drive.setTargetAtTime).not.toHaveBeenCalled()
})

test('分轨合奏只在高音量下为叠加留余量，默认音量、弹唱和自由琴键不变', () => {
  expect(performanceVolume(0, true)).toBe(0)
  expect(performanceVolume(65, true)).toBe(65)
  for (let volume = 1; volume <= 100; volume++) {
    expect(performanceVolume(volume, false)).toBe(volume)
    expect(performanceVolume(volume, true)).toBeGreaterThan(performanceVolume(volume - 1, true))
  }
  expect(performanceVolume(100, true)).toBeLessThan(73)
})

test('钢琴按实测伴奏音量留出峰值空间，调整音量不重接播放图', () => {
  const { synth, limiter, drive } = instrument('piano')
  synth.setRecording(true)
  const fixed = limiter.curve
  synth.setRecording(true, 0.65)
  const normal = limiter.curve
  expect(normal.at(-1)!).toBeGreaterThan(0.27)
  const mid = (normal.length - 1) / 2
  expect(normal[mid + 970]).toBeCloseTo(normal[mid + 485]! * 2, 5)
  expect(normal[mid + 970]!).toBeGreaterThan(fixed[mid + 970]!)
  for (let i = 1; i <= 100; i++) {
    const level = performanceVolume(i, true) / 100
    synth.setRecording(true, level)
    expect(limiter.curve.at(-1)! + 1.1 * level).toBeLessThan(1)
  }
  expect(drive.cancelScheduledValues).not.toHaveBeenCalled()
  synth.setRecording(true, Number.NaN)
  expect(limiter.curve).toBe(fixed)
})

test('分轨播放限制琴声的瞬态峰值，反复切换回独奏时恢复原曲线', () => {
  const { synth, limiter } = instrument('piano')
  const free = limiter.curve
  expect(free.at(-1)).toBeGreaterThan(0.9)
  synth.setRecording(true)
  const safe = limiter.curve
  const mid = (safe.length - 1) / 2
  expect(safe[mid]).toBe(0)
  expect(safe.every((sample, i) => !i || sample >= safe[i - 1]!)).toBe(true)
  expect(safe.every((sample, i) => sample === -safe[2 * mid - i]!)).toBe(true)
  expect(safe[mid + 512]).toBeCloseTo(safe[mid + 256]! * 2, 5)
  // 分轨文件接近满幅时，重采样后可能再高出约一成。
  expect(safe.at(-1)! + (performanceVolume(100, true) / 100) * 1.1).toBeLessThan(1)
  expect(safe[mid + 256]!).toBeGreaterThan(0.06)
  synth.setRecording(true)
  expect(limiter.curve).toBe(safe)
  synth.setRecording(false)
  expect(limiter.curve).toBe(free)
})

test('转谱工具降采样后播放与跟弹仍使用同一套钢琴延音、力度与峰值余量', () => {
  const { synth, gains, nodes } = instrument('piano')
  const compressed = {
    step: 0.04,
    cents: [0, 0, 0, 0, 0],
    levels: [1, 1, 1, 1, 1],
    brightness: [60, 50, 40, 35, 30],
  }
  const track = demoTrack(
    [
      [0, 200, 60, 80],
      [200, 400, 62, 80],
    ],
    [compressed, compressed],
  )
  synth.playDemo(track, 0, 1)
  synth.playKey(60, 80, compressed)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.2 + 0.078 + 0.38, 5))
  const gain = gains[2]!.linearRampToValueAtTime.mock.calls[0]![0]
  expect(gain).toBe(gains[4]!.linearRampToValueAtTime.mock.calls[0]![0])
  expect(gain).toBeCloseTo(timbres.piano.gain * 0.66 * 10 ** (1.2 / 20))
  expect(gain).toBeLessThan(timbres.piano.gain * 0.8)
})

test.each([
  [240, 61, 1, 0.075],
  [240, 62, 1, 0.118],
  [240, 62, 0.5, 0.236],
  [240, 64, 1, 0.192],
  [240, 53, 1, 0.086],
  [240, 65, 1, 0.086],
  [200, 60, 1, 0],
  [240, 60, 1, 0.04],
  [330, 60, 1, 0.13],
  [350, 62, 1, 0.228],
  [410, 62, 1, (0.288 * 0.11) / 0.14],
  [540, 62, 1, 0],
])('钢琴随间隔与音程调整制音，下一音 %i ms、MIDI %i、%s 倍速', (next, midi, speed, ring) => {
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
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1 + 0.2 / speed + ring + 0.38, 5))
})

test.each([
  [1, 0.12, 0.278],
  [0.5, 0.24, 0.556],
  [1, 0.25, 0.278],
  [1, 0.35, 0.35],
])('人声谱短按延续到换指，晚松手扣掉已经弹过的余音，速度 %s，持键 %s 秒', (speed, held, end) => {
  const { synth, context, nodes } = instrument('piano')
  const track = demoTrack(
    [
      [0, 200, 60, 80],
      [200, 400, 62, 80],
    ],
    [pianoCurve, pianoCurve],
  )
  const release = synth.playKey(60, 80, pianoCurve, speed, true, {
    note: track[0]!,
    next: track[1],
  })
  context.currentTime = held
  release()
  expect(nodes).toHaveLength(1)
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(end + 0.38, 5))
})

test('人声谱轻点长音不替用户按完，真正的换气不补音，停止时收回踏板', () => {
  const { synth, context, nodes, gains } = instrument('piano')
  const track = demoTrack(
    [
      [0, 900, 60, 80],
      [900, 1100, 62, 80],
      [1500, 1700, 64, 80],
    ],
    [pianoCurve, pianoCurve, pianoCurve],
  )
  const tap = synth.playKey(60, 80, pianoCurve, 1, true, { note: track[0]!, next: track[1] })
  context.currentTime = 0.05
  tap()
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.05 + 0.065 + 0.38, 5))
  context.currentTime = 0.9
  const pause = synth.playKey(62, 80, pianoCurve, 1, true, { note: track[1]!, next: track[2] })
  context.currentTime = 1.02
  pause()
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1.1 + 0.38, 5))
  context.currentTime = 1.08
  synth.releasePedal()
  expect(gains[5]!.setTargetAtTime).toHaveBeenLastCalledWith(0, 1.08, 0.006)
})

test.each([
  [60, 0.004],
  [62, 0.027],
])('提前弹到 MIDI %i 及时收掉已经松开的弦', (midi, time) => {
  const { synth, context, gains } = instrument('piano')
  const track = demoTrack(
    [
      [0, 200, 60, 80],
      [200, 400, midi, 80],
    ],
    [pianoCurve, pianoCurve],
  )
  const release = synth.playKey(60, 80, pianoCurve, 1, true, { note: track[0]!, next: track[1] })
  context.currentTime = 0.13
  release()
  context.currentTime = 0.16
  synth.playKey(midi, 80, pianoCurve, 1, true, { note: track[1]!, next: undefined })
  expect(gains[3]!.setTargetAtTime).toHaveBeenLastCalledWith(0, 0.16, time)
})

test('人声谱叠指松开旧键不再补延音，错键也不借用目标谱音的踏板', () => {
  const { synth, context, gains } = instrument('piano')
  const track = demoTrack(
    [
      [0, 200, 60, 80],
      [200, 400, 62, 80],
    ],
    [pianoCurve, pianoCurve],
  )
  const first = synth.playKey(60, 80, pianoCurve, 1, true, { note: track[0]!, next: track[1] })
  context.currentTime = 0.13
  const second = synth.playKey(64, 80, pianoCurve, 1, true, { note: track[1]!, next: undefined })
  expect(gains[3]!.setTargetAtTime).not.toHaveBeenCalled()
  context.currentTime = 0.15
  first()
  expect(gains[3]!.setTargetAtTime).toHaveBeenLastCalledWith(0, 0.15, 0.38 / 6)
  context.currentTime = 0.26
  second()
  expect(gains[5]!.setTargetAtTime).toHaveBeenLastCalledWith(0, 0.26, 0.38 / 6)
})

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
  expect(nodes[0]!.stop).toHaveBeenLastCalledWith(expect.closeTo(0.08 + 0.15 / 0.5 + 0.38, 5))
  context.currentTime = 0.18
  player.pause()
  context.currentTime = 1
  player.resume()
  expect(nodes).toHaveLength(2)
  expect(nodes[1]!.start.mock.calls[0]![1]).toBeGreaterThan(0.045)
  expect(gains[4]!.linearRampToValueAtTime).toHaveBeenCalledWith(
    expect.closeTo(timbres.piano.gain * 0.66),
    expect.closeTo(1.01, 5),
  )
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(expect.closeTo(1 + 0.1 / 0.5 + 0.38, 5))
  player.stop()
})

test.each([
  [60, 1, 0.022, 0.1],
  [60, 2, 0.02, 0.1],
  [60, 1, 0.012, 1],
  [62, 1, 0.004, 1],
  [62, 1, 0.014, 0.1],
  [53, 1, 0.014, 1],
  [53, 1, 0.021, 0.1],
])('人声钢琴按换字间的收声、音程和速度抬指，MIDI %i，%s 倍速', (midi, speed, lift, entry) => {
  const { synth, gains } = instrument('piano')
  const track = demoTrack(
    [
      [0, 200, 60, 80],
      [200, 400, midi, 80],
    ],
    [pianoCurve, { ...pianoCurve, levels: Array<number>(20).fill(entry) }],
  )
  synth.playDemo(track, 0, 1, 0, speed)
  expect(gains[2]!.setValueAtTime.mock.calls.at(-1)![1]).toBeCloseTo(1 + 0.2 / speed - lift, 5)
})

test.each([
  [1, 1, 200, 0, 0.013],
  [1, 0.1, 200, 0.022, 0.045],
  [0.1, 1, 200, 0.022, 0.045],
  [1, 1, 270, 0.022, 0.045],
])(
  '钢琴同键按两侧元音决定何时收弦，前音 %s、后音 %s，下一键 %i ms',
  (end, entry, next, lift, fade) => {
    const { synth, gains, nodes } = instrument('piano')
    const curve = { ...pianoCurve, brightness: Array<number>(20).fill(44) }
    const track = demoTrack(
      [
        [0, 200, 60, 80],
        [next, next + 200, 60, 80],
      ],
      [
        { ...curve, levels: curve.levels.slice().fill(end, 19) },
        { ...curve, levels: curve.levels.slice().fill(entry, 0, 1) },
      ],
    )
    const voice = synth.playDemo(track, 0, 1)
    const envelope = gains[2]!
    const damp = 1 + next / 1000 - lift
    expect(envelope.setValueAtTime.mock.calls.at(-1)![1]).toBeCloseTo(damp, 5)
    const ramps = envelope.exponentialRampToValueAtTime.mock.calls
    expect(ramps[0]![1]).toBeCloseTo(damp + fade, 5)
    expect(
      ramps.every(([gain, time], i) => !i || (time > ramps[i - 1]![1] && gain < ramps[i - 1]![0])),
    ).toBe(true)
    voice.retime!(1.1, 0.1, 0.5)
    expect(nodes).toHaveLength(1)
    expect(envelope.exponentialRampToValueAtTime.mock.calls.at(-3)![1]).toBeCloseTo(
      1.1 + (next / 1000 - 0.1) / 0.5 - lift + fade,
      5,
    )
  },
)

test('同键再击、级进和协和换指的旧弦依次放长，遇到长休止只留下渐弱的余音', () => {
  function fade(midi: number, at: number) {
    const { synth, gains } = instrument('piano')
    const track = demoTrack(
      [
        [0, 200, 60, 80],
        [at, at + 200, midi, 80],
      ],
      [pianoCurve, pianoCurve],
    )
    synth.playDemo(track, 0, 1)
    return gains[2]!.exponentialRampToValueAtTime.mock.calls
  }
  const same = fade(60, 200)
  const neighbor = fade(62, 200)
  const third = fade(64, 200)
  const rest = fade(62, 730)
  // 同键相隔一口气时不应再用短促的制音包络。
  expect(fade(60, 730)).toEqual(rest)
  expect(same[0]![0]).toBeLessThan(neighbor[0]![0])
  expect(neighbor[0]![0]).toBeLessThan(third[0]![0])
  expect(neighbor[0]![1]).toBeLessThan(third[0]![1])
  expect(rest[0]![0]).toBeGreaterThan(third[0]![0])
  expect(rest.at(-1)![1]).toBeLessThan(1.73)
  for (const calls of [same, neighbor, third, rest]) {
    expect(
      calls.every(([gain, time], i) => !i || (time > calls[i - 1]![1] && gain < calls[i - 1]![0])),
    ).toBe(true)
  }
})

test.each([0.5, 1, 1.25])('%s 倍速同键连唱先轻抬指，余响托到下一击，变速不重敲', (speed) => {
  const curve = {
    ...pianoCurve,
    brightness: Array<number>(20).fill(43),
    backingDb: -27,
    pianoDipDb: 0,
  }
  const track = demoTrack(
    [
      [0, 200, 60, 72],
      [200, 400, 60, 64],
    ],
    [curve, curve],
  )
  const { synth, gains, nodes, rates } = instrument('piano')
  const first = synth.playDemo(track, 0, 1, 0, speed)
  const boundary = 1 + 0.2 / speed
  const envelope = gains[2]!
  const damp = envelope.setValueAtTime.mock.lastCall![1]
  expect(damp).toBeCloseTo(boundary - 0.003, 6)
  const ramps = envelope.exponentialRampToValueAtTime.mock.calls
  expect(ramps.at(-3)![1]).toBeGreaterThan(boundary)
  expect(ramps.at(-3)![1]).toBeLessThan(boundary + 0.05)
  expect(ramps.at(-1)![1]).toBeCloseTo(boundary + 0.38)
  first.retime!(1.04, 0.04 * speed, 1)
  const adjusted = 1.04 + 0.2 - 0.04 * speed
  expect(envelope.setValueAtTime.mock.lastCall![1] - adjusted).toBeCloseTo(damp - boundary, 6)
  synth.playDemo(track, 1, adjusted)
  expect(nodes).toHaveLength(2)
  expect(nodes[1]!.start.mock.calls[0]![0]).toBe(adjusted)
  // 两击取自正常和轻力度的不同实录，按各自采样的基频核对实际音高。
  expect(rates[1]!.value * zoneFor('gentle', 60)[1]).toBeCloseTo(
    rates[0]!.value * zoneFor('normal', 60)[1],
    6,
  )
})

test.each([0.5, 1, 1.25])('%s 倍速跟练同键再击只制音一次，提前按键仍收弦', (speed) => {
  const curve = {
    ...pianoCurve,
    brightness: Array<number>(20).fill(43),
    backingDb: -27,
    pianoDipDb: 0,
  }
  const [first, second] = demoTrack(
    [
      [0, 200, 60, 72],
      [200, 400, 60, 66],
    ],
    [curve, curve],
  )
  function repeat(early: number, guided = true, paired = true) {
    const { synth, context, gains, nodes } = instrument('piano')
    const lift = synth.playKey(60, 72, curve, speed, true, {
      note: first!,
      next: paired ? second : undefined,
    })
    context.currentTime = 0.16 / speed
    lift()
    const gate = gains[3]!
    context.currentTime = 0.2 / speed - early
    if (guided) synth.playKey(60, 66, curve, speed, true, { note: second!, next: undefined })
    else synth.playKey(60)
    expect(nodes).toHaveLength(2)
    expect(nodes[0]!.stop.mock.lastCall![0]).toBeCloseTo(0.2 / speed + 0.38)
    return gate.setTargetAtTime
  }
  expect(repeat(0)).not.toHaveBeenCalled()
  expect(repeat(-0.025)).not.toHaveBeenCalled()
  expect(repeat(0.02)).toHaveBeenCalledWith(0, expect.closeTo(0.2 / speed - 0.02), 0.004)
  expect(repeat(0, false)).toHaveBeenCalledTimes(1)
  expect(repeat(0, true, false)).toHaveBeenCalledTimes(1)
})

test('跟弹连续同键只收掉刚松开的同音余振，不影响其他手指或自由琴键', () => {
  const { synth, context, gains } = instrument('piano')
  const first = synth.playKey(60, 80, pianoCurve)
  const second = synth.playKey(62, 80, pianoCurve)
  context.currentTime = 0.15
  first()
  second()
  context.currentTime = 0.18
  synth.playKey(60, 80, pianoCurve)
  expect(gains[3]!.setTargetAtTime).toHaveBeenLastCalledWith(0, 0.18, 0.004)
  expect(gains[5]!.setTargetAtTime).toHaveBeenCalledTimes(1)
  context.currentTime = 0.2
  synth.playKey(62)
  expect(gains[5]!.setTargetAtTime).toHaveBeenCalledTimes(1)
  context.currentTime = 0.8
  synth.playKey(62, 80, pianoCurve)
  expect(gains[5]!.setTargetAtTime).toHaveBeenCalledTimes(1)
})
