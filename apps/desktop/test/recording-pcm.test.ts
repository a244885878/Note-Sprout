import { expect, test, vi } from 'vitest'
import { attackLevel, readBacking, recordedPcm } from '../src/band/recordingPcm'
import { recordedBand } from '../src/band/recorded'
import { connectOutput } from '../src/piano/volume'

const rate = 22050

test('落键测量分开计算两侧功率，忽略低鼓和本键之外的声音', () => {
  const tone = (hz: number, phase: number) => {
    const pcm = new DataView(new ArrayBuffer(rate * 4))
    for (let i = rate / 2; i < rate; i++) {
      const value = Math.round(8000 * Math.sin((2 * Math.PI * i * hz) / rate))
      pcm.setInt16(4 * i, value, true)
      pcm.setInt16(4 * i + 2, phase * value, true)
    }
    return pcm
  }
  const stereo = tone(1800, -1)
  const mid = attackLevel(stereo, 0.5, 0.2)!
  expect(mid).toBeCloseTo(20 * Math.log10(8000 / 32768 / Math.SQRT2), 0)
  expect(mid).toBe(attackLevel(tone(1800, 1), 0.5, 0.2))
  expect(attackLevel(tone(80, 1), 0.5, 0.2)).toBeLessThan(mid - 20)
  expect(attackLevel(stereo, 0, 0.9)).toBeLessThan(-90)
  expect(attackLevel(stereo, 0.45, 0.04)).toBeLessThan(-90)
  expect(attackLevel(stereo, 0.95, 0.2)).toBeCloseTo(mid, 1)
  expect(attackLevel(stereo, 1, 0.2)).toBeUndefined()
})

function wave() {
  const bytes = new DataView(new ArrayBuffer(44 + rate * 4 * 5))
  const put = (at: number, tag: string) =>
    [...tag].forEach((c, i) => bytes.setUint8(at + i, c.charCodeAt(0)))
  put(0, 'RIFF')
  put(8, 'WAVEfmt ')
  put(36, 'data')
  bytes.setUint32(4, bytes.byteLength - 8, true)
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 2, true)
  bytes.setUint32(24, rate, true)
  bytes.setUint32(28, rate * 4, true)
  bytes.setUint16(32, 4, true)
  bytes.setUint16(34, 16, true)
  bytes.setUint32(40, bytes.byteLength - 44, true)
  bytes.setInt16(44, 8192, true)
  bytes.setInt16(46, -8192, true)
  bytes.setInt16(44 + 2 * rate * 4, 4096, true)
  return bytes.buffer
}

function gain() {
  return {
    gain: {
      value: 1,
      setValueAtTime: vi.fn(),
      linearRampToValueAtTime: vi.fn(),
      setTargetAtTime: vi.fn(),
      cancelScheduledValues: vi.fn(),
    },
    connect: vi.fn((target: AudioNode) => target),
    disconnect: vi.fn(),
  }
}
const source = () => ({
  start: vi.fn(),
  stop: vi.fn(),
  connect: vi.fn(),
  buffer: undefined as AudioBuffer | undefined,
})
function setup() {
  const events: ReturnType<typeof source>[] = []
  const outputs: ReturnType<typeof gain>[] = []
  const context = {
    currentTime: 0,
    sampleRate: 48000,
    createGain() {
      const output = gain()
      outputs.push(output)
      return output
    },
    createBufferSource() {
      const node = source()
      events.push(node)
      return node
    },
    createBuffer(_: number, length: number) {
      const channels = [new Float32Array(length), new Float32Array(length)]
      return { length, getChannelData: (i: number) => channels[i] }
    },
  }
  const input = {
    samples: new DataView(wave(), 44),
    bus: {} as AudioNode,
    volume: { value: 0.65 } as AudioParam,
  }
  return { events, outputs, context: context as unknown as AudioContext, input }
}

test('只读取原始伴奏，截断、变更格式和异常声明保留媒体播放', async () => {
  const bytes = wave()
  const samples = await readBacking(new Blob([bytes]))
  expect(samples?.byteLength).toBe(5 * rate * 4)
  expect(samples?.getInt16(0, true)).toBe(8192)
  expect(await readBacking(new Blob([bytes.slice(0, -4)]))).toBeUndefined()
  for (const field of [0, 4, 8, 12, 16, 20, 22, 24, 28, 32, 34, 36, 40]) {
    const changed = bytes.slice(0)
    const view = new DataView(changed)
    view.setUint8(field, view.getUint8(field) ^ 1)
    expect(await readBacking(new Blob([changed]))).toBeUndefined()
  }
})

test('伴奏按同一时钟分块，接缝有重采样余量，跟练接指不重新起音，停下撤销预排', () => {
  const { context, input, events, outputs } = setup()
  const band = recordedPcm(context, input)
  band.schedule(0.03, 0)
  band.schedule(0.046, 0.016)
  band.schedule(0.17, 0.16)
  expect(events).toHaveLength(1)
  const block = events[0]!
  expect(block.start).toHaveBeenCalledWith(0.03)
  expect(block.buffer?.getChannelData(0)[0]).toBe(0.25)
  expect(block.buffer?.getChannelData(1)[0]).toBe(-0.25)
  expect(block.buffer?.getChannelData(0)[2 * rate]).toBe(0.125)
  input.volume.value = 0.45
  band.schedule(1.75, 1.72)
  expect(outputs[0]!.gain.setTargetAtTime).toHaveBeenCalledWith(0.45, 1.75, 0.005)
  expect(events).toHaveLength(2)
  expect(events[1]!.start.mock.calls[0]![0]).toBe(block.stop.mock.calls[0]![0])
  expect(events[1]!.buffer?.getChannelData(0)[0]).toBe(0.125)
  band.cancel()
  expect(events[1]!.stop).toHaveBeenLastCalledWith(0.005)
  band.schedule(3, 5)
  expect(events).toHaveLength(2)
})

test('帧回调错过下一块开头时直接跳到当前采样，接指容差不能使整段落后', () => {
  const { context, input, events } = setup()
  const band = recordedPcm(context, input)
  band.schedule(0, 0)
  band.schedule(1.63, 1.63)
  expect(events).toHaveLength(1)
  input.samples.setInt16(Math.ceil(2.05 * rate) * 4, 16384, true)
  band.schedule(2.05, 2.05)
  expect(events).toHaveLength(2)
  expect(events[1]!.buffer?.getChannelData(0)[0]).toBe(0.5)
  expect(events[1]!.start.mock.calls[0]![0]).toBeCloseTo(2.05, 4)
})

test.each(['正常', '等待定位', '再次变速'])('变速切回原速后媒体不会与分块并播 · %s', (state) => {
  const { context, input, events } = setup()
  const audio = Object.assign(new EventTarget(), {
    currentTime: 0,
    playbackRate: 1,
    duration: 5,
    paused: true,
    seeking: false,
    muted: false,
    play: vi.fn(async () => {
      audio.paused = false
    }),
    pause: vi.fn(() => {
      audio.paused = true
    }),
  })
  const band = recordedBand(audio as unknown as HTMLAudioElement, 0.25, context, input)
  band.schedule(0, 0, 0.25)
  expect(audio.play).not.toHaveBeenCalled()
  band.setSpeed(0.5)
  band.schedule(0.2, 0.8, 0.5)
  expect(events[0]!.stop).toHaveBeenLastCalledWith(0.005)
  expect(audio.play).toHaveBeenCalledOnce()
  expect(audio.currentTime).toBeCloseTo(0.2)
  audio.seeking = state !== '正常'
  band.setSpeed(1)
  band.schedule(0.6, 1.6, 0.25)
  expect(audio.paused || audio.muted).toBe(true)
  expect(events).toHaveLength(2)
  if (state === '再次变速') {
    band.setSpeed(0.5)
    band.schedule(0.7, 2, 0.5)
    expect(audio.currentTime).toBe(0.5)
  }
  audio.seeking = false
  audio.dispatchEvent(new Event('seeked'))
  expect(audio.muted).toBe(false)
  expect(audio.paused).toBe(state !== '再次变速')
  band.reset()
  expect(events[1]!.stop).toHaveBeenLastCalledWith(0.005)
})

test('主奏合奏只在叠加峰值过强时保护总线，切回独奏恢复原来的输出', () => {
  const { context, outputs } = setup()
  const limit = { ...gain(), curve: new Float32Array() }
  const guard = { ...gain(), curve: new Float32Array() }
  const createWaveShaper = vi.fn().mockReturnValueOnce(limit).mockReturnValueOnce(guard)
  const output = gain()
  const compressor = {
    ...gain(),
    threshold: { value: 0 },
    knee: { value: 0 },
    ratio: { value: 0 },
    attack: { value: 0 },
    release: { value: 0 },
  }
  Object.assign(context, {
    destination: {},
    createWaveShaper,
    createDynamicsCompressor: () => compressor,
  })
  const mix = connectOutput(context, output as unknown as GainNode)
  const input = outputs.find((node) =>
    node.connect.mock.calls.some(([target]) => target === (limit as unknown as AudioNode)),
  )!
  const solo = limit.curve
  mix.setRecording(true, 0.65)
  const fallback = limit.curve
  expect(createWaveShaper).toHaveBeenCalledTimes(1)
  mix.setRecording(true, 0.65, true)
  const bus = mix.recordingBus()
  expect(bus.gain.value).toBe(0.5)
  expect(input.gain.value).toBe(0.5)
  expect(limit.connect).toHaveBeenLastCalledWith(bus)
  expect(limit.curve.at(-1)).toBeGreaterThan(fallback.at(-1)!)
  for (const value of [-0.875, -0.25, 0, 0.125, 0.875])
    expect(guard.curve[2048 + 1024 * value]).toBeCloseTo(value, 6)
  expect(guard.curve.at(-1)).toBeLessThan(1)
  expect(guard.curve.at(-1)).toBeGreaterThan(0.98)
  expect(guard.curve[0]).toBe(-guard.curve.at(-1)!)
  // 原始峰值超过 1 后仍沿软限幅曲线上升。换乐器保留伴奏连接与时间轴。
  const piano = limit.curve
  expect(piano[3072]).toBeLessThan(piano[3328]!)
  expect(piano[2048 + 256]).toBeCloseTo(0.25 * 10 ** (-6.48 / 20), 6)
  const connections = limit.connect.mock.calls.length
  mix.setRecording(true, undefined, true)
  expect(limit.curve).not.toBe(piano)
  expect(limit.curve[2304]).toBeCloseTo(0.25 * 10 ** (-3.35 / 20), 6)
  expect(compressor.attack.value).toBe(0.003)
  expect(compressor.ratio.value).toBe(8)
  mix.setRecording(true, 0.65, true)
  expect(limit.curve).toBe(piano)
  expect(compressor.attack.value).toBe(0.0004)
  expect(limit.connect).toHaveBeenCalledTimes(connections)
  mix.setRecording(true)
  expect(limit.connect).toHaveBeenLastCalledWith(context.destination)
  expect(input.gain.value).toBe(1)
  expect(limit.curve.at(-1)).toBeLessThan(0.206)
  mix.setRecording(false)
  expect(limit.connect).toHaveBeenLastCalledWith(context.destination)
  expect(limit.curve).toBe(solo)
  mix.setRecording(true, 0.65, true)
  expect(mix.recordingBus()).toBe(bus)
  expect(createWaveShaper).toHaveBeenCalledTimes(2)
})
