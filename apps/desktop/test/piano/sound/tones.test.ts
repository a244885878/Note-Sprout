import { afterEach, beforeAll, expect, test, vi } from 'vitest'
import { loadSamples } from './grand'
import * as grand from '../../../src/piano/sound/grand'
import { frequency } from '@notesprout/music-theory'
import { createSynth, toneLabels, type Tone } from '../../../src/piano/sound/sound'
import { instrument as makeVoice, zoneFor } from '../../../src/piano/tones/instrument'
import { toneFamilies } from '../../../src/piano/tones/timbres'

beforeAll(loadSamples)

const param = () => ({
  value: 0,
  setValueAtTime: vi.fn(),
  linearRampToValueAtTime: vi.fn(),
  exponentialRampToValueAtTime: vi.fn(),
  setTargetAtTime: vi.fn(),
})

const connect = <T>(node: T) => node
const oscillator = () => ({
  buffer: null as AudioBuffer | null,
  frequency: param(),
  playbackRate: param(),
  detune: param(),
  setPeriodicWave: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  connect,
})

// 记录 Web Audio 的调度指令，验证所有附加振荡器与主音同时起停。
function instrument(tone: Tone) {
  const nodes: ReturnType<typeof oscillator>[] = []
  const context = {
    currentTime: 0,
    sampleRate: 44100,
    destination: {},
    createBiquadFilter: () => ({ frequency: param(), Q: param(), gain: param(), connect }),
    createGain: () => ({ gain: param(), connect }),
    createWaveShaper: () => ({ connect }),
    createDynamicsCompressor: () => ({
      connect,
      threshold: param(),
      knee: param(),
      ratio: param(),
      attack: param(),
      release: param(),
    }),
    createBuffer: (numberOfChannels: number, length: number, sampleRate: number) => {
      const data = Array.from({ length: numberOfChannels }, () => new Float32Array(length))
      return { sampleRate, numberOfChannels, getChannelData: (i: number) => data[i]! }
    },
    createPeriodicWave: (_real: Float32Array, sine: Float32Array) => sine,
    createBufferSource: () => {
      const node = oscillator()
      nodes.push(node)
      return node
    },
    createOscillator: () => {
      const osc = oscillator()
      nodes.push(osc)
      return osc
    },
  }
  vi.stubGlobal('AudioContext', function () {
    return context
  })
  return { nodes, context, synth: createSynth(tone) }
}
afterEach(() => vi.unstubAllGlobals())

// 直接测量浏览器解码的真实录音。只检查 playbackRate 会漏掉录音本身的偏差。
function spectrum(buffer: AudioBuffer, start: number, end: number) {
  const rate = buffer.sampleRate
  const x = buffer.getChannelData(0).slice(Math.round(start * rate), Math.round(end * rate))
  if (buffer.numberOfChannels === 2) {
    const right = buffer.getChannelData(1).subarray(Math.round(start * rate))
    for (let i = 0; i < x.length; i++) x[i] = (x[i]! + right[i]!) / 2
  }
  const rms = Math.sqrt(x.reduce((sum, v) => sum + v * v, 0) / x.length)
  const windowed = x.map((v, i) => v * (1 - Math.cos((2 * Math.PI * i) / (x.length - 1))))
  function level(hz: number) {
    const w = (2 * Math.PI * hz) / rate
    let a = 0,
      b = 0
    for (let i = 0; i < x.length; i++) {
      a += windowed[i]! * Math.sin(w * i)
      b += windowed[i]! * Math.cos(w * i)
    }
    return 20 * Math.log10(Math.hypot(a, b) / x.length)
  }
  return { rms, level }
}

test('钢琴分轨主奏三档双声道逐区定音，合成单声道不丢基音，交接处不跳区或削顶', () => {
  const { context } = instrument('piano')
  for (const layer of ['gentle', 'normal', 'firm'] as const) {
    for (let midi = 39; midi <= 83; midi++) {
      const [key, hz, , frames, loop, tuning] = zoneFor(layer, midi)
      expect(Math.abs(key - midi)).toBeLessThanOrEqual(2)
      if (key !== midi) continue
      const { source } = makeVoice(context as unknown as AudioContext, 'piano', midi, 70, layer)
      const sample = source.buffer!
      const { level, rms } = spectrum(sample, 0.02, 0.14)
      expect(rms).toBeCloseTo(0.133, 3)
      expect(level(hz)).toBeGreaterThan(level(hz / 2) + 15)
      expect(Math.abs(1200 * Math.log2(hz / frequency(key)))).toBeLessThan(25)
      expect(sample.numberOfChannels).toBe(2)
      const left = sample.getChannelData(0)
      const right = sample.getChannelData(1)
      expect(left.some((v, i) => Math.abs(v - right[i]!) > 0.01)).toBe(true)
      for (const pcm of [left, right]) expect(pcm.every((x) => Math.abs(x) < 0.9)).toBe(true)
      expect(source.loop).toBe(true)
      const period = (frames - loop) / sample.sampleRate
      const drift = 1200 * Math.log2(Math.round(hz * period) / (hz * period))
      expect(tuning[0]![1]).toBe(0)
      expect(Math.abs(drift + tuning.at(-1)![1])).toBeLessThan(0.01)
    }
  }
})

test('分轨钢琴按触键选实录，连击、续播与照谱手弹共用同一层，弹唱和器乐沿用原音源', () => {
  const { synth, nodes } = instrument('piano')
  const expression = {
    step: 0.01,
    levels: Array<number>(24).fill(1),
    cents: Array<number>(24).fill(0),
    brightness: Array<number>(24).fill(45),
    backingDb: -23,
  }
  const note = { midi: 60, start: 0, seconds: 0.24, velocity: 64, expression }
  const repeat = { ...note, repeatTouch: 0.8 }
  synth.playDemo([note], 0, 1)
  synth.playDemo([repeat], 0, 2)
  synth.playDemo([repeat], 0, 3, 0.08, 0.8)
  synth.playKey(60, 64, expression, 1, true, { note: repeat, next: undefined })
  synth.playDemo([{ ...note, velocity: 85 }], 0, 4)
  synth.playDemo([note], 0, 5, 0, 1, true)
  synth.play(60, 6, 0.24, 68, 0.2, 0.04)
  synth.playKey(60)
  expect(nodes).toHaveLength(8)
  const [mid, soft, resumed, hand, firm, instrumental, chord, free] = nodes.map((n) => n.buffer)
  expect(new Set([mid, soft, firm, free]).size).toBe(4)
  expect(resumed).toBe(soft)
  expect(hand).toBe(soft)
  expect(chord).toBe(free)
  expect(instrumental).toBe(free)
})

test('演奏途中其他页面操作备妥实录，同一次播放的琴键仍使用原音源', () => {
  const { synth, nodes } = instrument('piano')
  const expression = {
    step: 0.01,
    levels: Array<number>(24).fill(1),
    cents: Array<number>(24).fill(0),
    brightness: Array<number>(24).fill(45),
    backingDb: -23,
  }
  const note = { midi: 60, start: 0, seconds: 0.24, velocity: 64, expression }
  const activate = vi.spyOn(grand, 'activateGrand').mockReturnValueOnce(false)
  try {
    synth.beginTake()
    synth.playDemo([note], 0, 1)
    expect(grand.activateGrand()).toBe(true)
    synth.playDemo([note], 0, 2)
    synth.beginTake()
    synth.playDemo([note], 0, 3)
    const [first, next, replay] = nodes.map((n) => n.buffer)
    expect(next).toBe(first)
    expect(replay).not.toBe(first)
  } finally {
    activate.mockRestore()
  }
})

test.each([52, 53])('钢琴 %i 分区的音身和长按循环都与标称基音一致', (midi) => {
  const { synth, nodes } = instrument('piano')
  synth.playKey(midi)
  const sample = nodes[0]!.buffer!
  const [, hz, , frames, loop, tuning] = zoneFor('piano', midi)
  for (const [start, end] of [
    [0.12, 0.45],
    [0.4, 0.88],
  ] as const) {
    const { level } = spectrum(sample, start, end)
    // 基音附近三个频点，在对数幅度上做抛物线插值。
    const left = level(hz - 0.5),
      center = level(hz),
      right = level(hz + 0.5)
    const peak = hz + (0.25 * (left - right)) / (left + right - 2 * center)
    expect(Math.abs(1200 * Math.log2(peak / hz))).toBeLessThan(1)
    expect(level(4 * hz) - center).toBeLessThan(-9)
  }
  const period = (frames - loop) / sample.sampleRate
  const loopHz = Math.round(hz * period) / period
  const drift = tuning.at(-1)?.[1] ?? 0
  expect(Math.abs(1200 * Math.log2(loopHz / hz) + drift)).toBeLessThan(0.5)
})

test('古筝 G4 单次触键的余音没有二次拨弦和异音', () => {
  const { synth, nodes } = instrument('guzheng')
  synth.playKey(67)
  expect(nodes).toHaveLength(1)
  const sample = nodes[0]!.buffer!
  const { level } = spectrum(sample, 0.2, 0.31)
  expect(level(1321) - level(392)).toBeLessThan(-30)
  expect(level(4470) - level(392)).toBeLessThan(-35)
  expect(spectrum(sample, 0.25, 0.29).rms).toBeLessThan(spectrum(sample, 0.18, 0.22).rms * 1.1)
})

test('全音域定音点按采样时间递增，只校正录音本身的偏移', () => {
  for (const tone of toneFamilies.flatMap((group) => group.tones)) {
    for (let midi = 21; midi <= 108; midi++) {
      const [, , , frames, loop, tuning] = zoneFor(tone, midi)
      let previous = -1
      for (const [time, cents] of tuning) {
        expect(time).toBeGreaterThan(previous)
        expect(time).toBeLessThanOrEqual((loop || frames) / 24000 + 0.0001)
        expect(Math.abs(cents)).toBeLessThan(60)
        previous = time
      }
    }
  }
})

test.each([
  ['violin', 90],
  ['cello', 82],
] as const)('%s 校正长音循环，换键和续播从当前采样位置开始', (tone, midi) => {
  const { nodes, context } = instrument(tone)
  const [, hz, , , loop, tuning] = zoneFor(tone, midi)
  const [a, b] = tuning
  const [end, drift] = tuning.at(-1)!
  expect(drift).toBeGreaterThan(18)
  const midway = (a![0] + b![0]) / 2
  const voice = () => makeVoice(context as unknown as AudioContext, tone, midi, 75)
  voice().start(1, midway)
  const adjust = nodes[0]!.detune
  expect(adjust.setValueAtTime).toHaveBeenCalledWith(expect.closeTo((a![1] + b![1]) / 2), 1)
  expect(adjust.linearRampToValueAtTime).toHaveBeenLastCalledWith(
    drift,
    expect.closeTo(1 + ((end - midway) * hz) / frequency(midi)),
  )
  voice().start(0, loop / 24000 + 0.1)
  expect(nodes[1]!.detune.setValueAtTime).toHaveBeenCalledExactlyOnceWith(drift, 0)
  expect(nodes[1]!.detune.linearRampToValueAtTime).not.toHaveBeenCalled()
})

test('分类菜单覆盖每个音色且不重复', () => {
  const keys = toneFamilies.flatMap((family) => family.tones)
  expect(keys.sort()).toEqual(Object.keys(toneLabels).sort())
  expect(new Set(keys.map((key) => zoneFor(key, 60)[2])).size).toBe(keys.length)
})

test('所有音色保留 A4 音高，松开时采样与颤音一起释放', () => {
  for (const tone of toneFamilies.flatMap(({ tones }) => tones)) {
    const { nodes, synth, context } = instrument(tone)
    const release = synth.playKey(69)
    expect(nodes[0]!.playbackRate.value * zoneFor(tone, 69)[1]).toBeCloseTo(440)
    context.currentTime = 0.25
    release()
    for (const node of nodes) {
      expect(node.start.mock.calls[0]![0]).toBe(0)
      expect(node.stop.mock.calls.at(-1)![0]).toBeGreaterThan(0.25)
      expect(node.stop.mock.calls.at(-1)![0]).toBeLessThan(0.75)
    }
  }
})

test('更换音色只重排未来的音，暂停时不会留下预排泛音', () => {
  const { nodes, synth } = instrument('organ')
  synth.playKey(60)
  const cancel = synth.play(69, 0.35, 1.1, 70, 0.2)
  synth.changeTone('vibraphone')
  expect(nodes[0]!.stop).toHaveBeenCalledExactlyOnceWith(60.21)
  expect(nodes[1]!.stop).toHaveBeenLastCalledWith(0)
  expect(nodes.slice(2)).toHaveLength(2)
  cancel()
  for (const node of nodes.slice(2)) {
    expect(node.start.mock.calls[0]![0]).toBe(0.35)
    expect(node.stop).toHaveBeenLastCalledWith(0)
  }
  synth.changeTone('cello')
  expect(nodes).toHaveLength(4)
})

test('高音区使用单一录音，管乐按谱面时值收音', () => {
  const { nodes, synth } = instrument('epiano')
  synth.playKey(108)
  expect(nodes).toHaveLength(1)
  synth.changeTone('trumpet')
  synth.play(69, 1, 2, 80, 0.32)
  expect(nodes[1]!.stop).toHaveBeenCalledExactlyOnceWith(expect.closeTo(1.43))
})

test('音色库覆盖高低音区，每个循环有完整的起音和音身', () => {
  const offsets = new Set<number>()
  for (const tone of toneFamilies.flatMap(({ tones }) => tones)) {
    const zones = new Set(Array.from({ length: 88 }, (_, i) => zoneFor(tone, i + 21)))
    expect(zones.size).toBeGreaterThanOrEqual(6)
    for (const [key, hz, offset, frames, loop] of zones) {
      expect(offsets.has(offset)).toBe(false)
      offsets.add(offset)
      expect(Math.abs(69 + 12 * Math.log2(hz / 440) - key)).toBeLessThan(0.5)
      expect(loop).toBeLessThan(frames)
      if (tone !== 'marimba') expect(loop).toBeGreaterThan(0)
    }
  }
})
