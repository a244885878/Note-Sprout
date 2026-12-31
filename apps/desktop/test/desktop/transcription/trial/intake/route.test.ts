import { beforeEach, expect, it, vi } from 'vitest'
import { primary } from '../../../../../electron/renderer/transcription/trial/intake/primary'
import { measurePair } from '../../../../../electron/renderer/transcription/trial/pair'
import { run } from '../../../../../electron/renderer/transcription/trial/run'
import { prepare } from '../../../../../electron/renderer/transcription/trial/score'
import { readBacking } from '../../../../../src/band/recording/recordingPcm'
import { pair } from '../../engine/fixture'

vi.mock('../../../../../electron/renderer/playback/audio', () => ({ studio: () => ({}) }))
vi.mock('../../../../../src/band/recording/recordingPcm', () => ({ readBacking: vi.fn() }))
vi.mock('../../../../../electron/renderer/transcription/trial/pair', () => ({
  measurePair: vi.fn(),
}))
vi.mock('../../../../../electron/renderer/transcription/trial/run', () => ({ run: vi.fn() }))
vi.mock('../../../../../src/importer/enhance/native', () => ({
  calibrate: async (_notes: unknown, curves: unknown[]) => curves,
}))
const signal = new AbortController().signal
const recording = pair(2000, [
  { at: 140, end: 560, key: 59 },
  { at: 720, end: 1410, key: 62 },
])
function request() {
  const blank = () => new Float32Array(16000)
  const input = new Float32Array(88200).fill(0.25)
  return {
    audio: {
      getChannelData: () => input,
      numberOfChannels: 1,
      length: input.length,
      duration: 2,
      sampleRate: 44100,
    } as unknown as AudioBuffer,
    original: new File(['source'], '原声.mp3'),
    backing: new Blob(['backing']),
    stems: { rhythm: blank(), voice: blank(), bass: blank(), harmony: blank() },
  }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(readBacking).mockResolvedValue(new DataView(new ArrayBuffer(176400)))
  vi.mocked(measurePair).mockResolvedValue(recording)
  vi.mocked(run).mockImplementation(async (input) => prepare(input))
})

it('沿用分轨前的解码声道，生成能完整打开的独立曲谱，分轨缓冲仍可回退', async () => {
  const input = request()
  const before = structuredClone(input.stems)
  const sheet = await primary(input, signal)
  const [mix, vocal] = vi.mocked(measurePair).mock.calls[0]!
  expect(mix[0]).toBe(8192)
  expect(vocal[0]).toBe(8192)
  expect(mix.buffer).not.toBe(vocal.buffer)
  expect(input.stems).toEqual(before)
  expect(sheet).toMatchObject({ nativeVersion: 1, melodyVersion: 5, performanceVersion: 6 })
  expect(sheet.phrasing.map((n) => n[2])).toEqual([59, 62])
  expect(sheet.expression).toHaveLength(2)
  expect(sheet.sections).toHaveLength(1)
  expect(sheet).not.toHaveProperty('stems')
  expect(sheet).not.toHaveProperty('audio')
})

it('开始前取消或音频时钟不符时不启动测量', async () => {
  const input = request()
  await expect(primary(input, AbortSignal.abort())).rejects.toMatchObject({ name: 'AbortError' })
  expect(readBacking).not.toHaveBeenCalled()
  const changed = { ...input, audio: { ...input.audio, sampleRate: 32000 } as AudioBuffer }
  await expect(primary(changed, signal)).rejects.toThrow()
  vi.mocked(readBacking).mockResolvedValueOnce(undefined)
  await expect(primary(input, signal)).rejects.toThrow()
  expect(measurePair).not.toHaveBeenCalled()
})

it('定谱成功但小节无法打开时应保留初稿回退机会', async () => {
  vi.mocked(run).mockImplementationOnce(async (input) => {
    const result = prepare(input)
    return { ...result, layout: { ...result.layout!, sections: [] } }
  })
  await expect(primary(request(), signal)).rejects.toThrow()
})
