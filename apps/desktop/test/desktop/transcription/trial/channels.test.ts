import { afterEach, expect, it, vi } from 'vitest'
import {
  channels,
  fromDecoded,
  pairedChannels,
} from '../../../../electron/renderer/transcription/analysis/measure'
import { readBacking } from '../../../../src/band/recording/recordingPcm'
import { prepareLead } from '../../../../electron/renderer/transcription/analysis/polarity'

vi.mock('../../../../src/band/recording/recordingPcm', () => ({ readBacking: vi.fn() }))

const file = new Blob(['test'])
const signal = new AbortController().signal

function decode(a: number[], b?: number[]) {
  const read = vi.fn(async () => {
    const data = [new Float32Array(a), new Float32Array(b ?? a)]
    return {
      length: a.length,
      sampleRate: 44100,
      duration: a.length / 44100,
      numberOfChannels: b ? 2 : 1,
      getChannelData: (i: number) => data[i]!,
    }
  })
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = read
    },
  )
  const bytes = new DataView(new ArrayBuffer(4 * Math.floor(a.length / 2)))
  vi.mocked(readBacking).mockResolvedValue(bytes)
  return { read, bytes }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('一次解码取得原混音与分轨残差，原声不受伴奏削波影响，保留旧版的侧声道', async () => {
  const { read, bytes } = decode([1, 1, 0.25, -0.25, -1, -1, 1], [0.5, 0, 0.5, 0.5, -1, -1, 0])
  bytes.setInt16(0, -32767, true)
  bytes.setInt16(4, 32767, true)
  bytes.setInt16(6, -32767, true)
  const { mix, pcm, samples } = await pairedChannels(file, file, signal)
  expect(read).toHaveBeenCalledTimes(1)
  expect(samples).toBe(bytes)
  expect(Array.from(mix)).toEqual([20480, 8192, -32768])
  expect(Array.from(pcm)).toEqual([32767, 8192, -32768])
  expect(mix.buffer).not.toBe(pcm.buffer)
  const old = await channels(file, file, signal)
  expect(Array.from(old.side)).toEqual([28672, -32768, 0])
  expect(old.pcm).toEqual(pcm)
})

it('单声道沿用同一采样时钟，拒绝缺帧或不配套的伴奏', async () => {
  decode([0.25, 0.5, -1, 0.5])
  const result = await pairedChannels(file, file, signal)
  expect(result.mix).toEqual(new Int16Array([12288, -8192]))
  vi.mocked(readBacking).mockResolvedValue(new DataView(new ArrayBuffer(4)))
  await expect(pairedChannels(file, file, signal)).rejects.toThrow('不匹配')
  vi.mocked(readBacking).mockResolvedValue(undefined)
  await expect(pairedChannels(file, file, signal)).rejects.toThrow('音轨')
})

it('解码未完成时取消，不读取后续声道', async () => {
  const { read } = decode([0.3, 0.6])
  const controller = new AbortController()
  const pending = pairedChannels(file, file, controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(read).not.toHaveBeenCalled()
})

it('录音与主声左右全程反相时，两路一起恢复极性，新导入与重试同相同长', async () => {
  const a = Array.from({ length: 8820 }, (_, i) => 0.45 * Math.sin(i / 19))
  const { read, bytes } = decode(
    a,
    a.map((x) => -x),
  )
  for (let i = 0; i < bytes.byteLength; i += 4) {
    const value = Math.round((32767 * (a[i / 2]! + a[i / 2 + 1]!)) / 6)
    bytes.setInt16(i, value, true)
    bytes.setInt16(i + 2, value, true)
  }
  const decoded = (await read()) as AudioBuffer
  prepareLead(decoded)
  expect(decoded.getChannelData(1)).toEqual(decoded.getChannelData(0))
  const first = await fromDecoded(decoded, file, signal)
  const retry = await pairedChannels(file, file, signal)
  expect(retry.mix).toEqual(first.mix)
  expect(retry.pcm).toEqual(first.pcm)
  expect(retry.mix).toHaveLength(4410)
  expect(Math.max(...retry.mix)).toBeGreaterThan(14000)
  expect(Math.max(...retry.pcm)).toBeGreaterThan(9300)
  expect(Math.max(...retry.pcm)).toBeLessThan(10000)
  decode(
    a,
    a.map((x) => -x),
  )
  const old = await channels(file, file, signal)
  expect(old.pcm.every((n) => n === 0)).toBe(true)
  expect(retry.mix).toEqual(old.side)
})

it('一小段中置声音也要保留，静音和单声道不做反相', async () => {
  const a = Array.from({ length: 8820 }, (_, i) => 0.5 * Math.sin(i / 20))
  for (const b of [undefined, a.map((x, i) => (i < 8700 ? -x : x)), a.map(() => 0)]) {
    const { read } = decode(a, b)
    const audio = (await read()) as AudioBuffer
    prepareLead(audio)
    expect(audio.getChannelData(0)).toEqual(new Float32Array(a))
    if (b) expect(audio.getChannelData(1)).toEqual(new Float32Array(b))
  }
})

it('左右相加只留下量化残差时用同一侧还原两路，重复预处理不再改波形', async () => {
  const left = Array.from({ length: 8820 }, (_, i) => 0.45 * Math.sin(i / 22))
  const { read } = decode(
    left,
    left.map((x) => -x + 1 / 32768),
  )
  const audio = (await read()) as AudioBuffer
  prepareLead(audio)
  prepareLead(audio)
  const a = audio.getChannelData(0)
  const b = audio.getChannelData(1)
  expect(a.every((v, i) => v === b[i])).toBe(true)
  expect(a).toEqual(new Float32Array(left))
})

it('宽声场中的中置人声不会因为伴奏左右反相而被抹除', async () => {
  const pan = Array.from({ length: 8820 }, (_, i) => 0.72 * Math.sin(i / 13))
  const { bytes } = decode(
    pan.map((x) => x + 0.01),
    pan.map((x) => -x + 0.01),
  )
  for (let i = 0; i < bytes.byteLength; i += 4) {
    const value = Math.round((32767 * (pan[i / 2]! + pan[i / 2 + 1]!)) / 2)
    bytes.setInt16(i, value, true)
    bytes.setInt16(i + 2, -value, true)
  }
  const { pcm, mix } = await pairedChannels(file, file, signal)
  expect(mix.every((n) => n === 328)).toBe(true)
  expect(pcm).toEqual(mix)
})
