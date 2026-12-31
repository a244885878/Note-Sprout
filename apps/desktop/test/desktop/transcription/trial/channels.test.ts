import { afterEach, expect, it, vi } from 'vitest'
import {
  channels,
  pairedChannels,
} from '../../../../electron/renderer/transcription/analysis/measure'
import { readBacking } from '../../../../src/band/recording/recordingPcm'

vi.mock('../../../../src/band/recording/recordingPcm', () => ({ readBacking: vi.fn() }))

const file = new Blob(['test'])
const signal = new AbortController().signal

function decode(a: number[], b?: number[]) {
  const read = vi.fn(async () => ({
    length: a.length,
    duration: a.length / 44100,
    numberOfChannels: b ? 2 : 1,
    getChannelData: (i: number) => new Float32Array(i ? b! : a),
  }))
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
