import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { inspect } from '../../../../electron/renderer/import/review'
import { measureVoice } from '../../../../electron/renderer/transcription/analysis/measure'
import { measurePair } from '../../../../electron/renderer/transcription/trial/pair'
import { lane } from '../engine/fixture'

vi.mock('../../../../electron/renderer/import/review', () => ({ inspect: vi.fn() }))
vi.mock('../../../../electron/renderer/transcription/analysis/measure', () => ({
  measureVoice: vi.fn(),
}))
const mixed = lane(700, [{ at: 20, end: 600, key: 52 }])
const vocal = lane(700, [{ at: 30, end: 620, key: 56 }])
const identify = (pcm: Int16Array) => (pcm === mixed.pcm ? mixed : vocal)

beforeEach(() => {
  vi.stubGlobal('location', { href: 'app://test/renderer/index.html' })
  vi.mocked(inspect).mockImplementation(async (_, pcm) => identify(pcm).world)
  vi.mocked(measureVoice).mockImplementation(async ({ pcm }) => identify(pcm))
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetAllMocks()
})

it('两个神经测量并行，原生测量严格串行，各自保持声道身份，不传旧谱', async () => {
  let release!: () => void
  const barrier = new Promise<void>((ok) => {
    release = ok
  })
  vi.mocked(inspect).mockImplementationOnce(async (_, pcm) => {
    await barrier
    return identify(pcm).world
  })
  const job = measurePair(mixed.pcm, vocal.pcm, new AbortController().signal)
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(measureVoice).toHaveBeenCalledTimes(2)
  for (const [input] of vi.mocked(measureVoice).mock.calls) {
    expect(input.notes).toBeUndefined()
    expect(input.side).toBeUndefined()
    expect(input.base).toBe('app://test/renderer/')
  }
  release()
  const pair = await job
  expect(inspect).toHaveBeenCalledTimes(2)
  for (const [mode, , notes] of vi.mocked(inspect).mock.calls) {
    expect(mode).toBe('contour')
    expect(notes).toEqual([])
  }
  for (const [name, frames] of [
    ['mix', mixed],
    ['vocal', vocal],
  ] as const) {
    expect(pair[name]).toMatchObject({ kind: name, origin: 0, rate: 22050 })
    expect(pair[name].frames.pcm).toBe(frames.pcm)
    expect(pair[name].frames.swift).toBe(frames.swift)
    expect(pair[name].frames.world).toBe(frames.world)
  }
})

it('一条路失败时及时取消未完成的原生请求和另一条路', async () => {
  const signals: AbortSignal[] = []
  vi.mocked(inspect).mockImplementationOnce(async (_m, _p, _n, signal) => {
    signals.push(signal)
    return new Promise<Int32Array>((_, reject) =>
      signal.addEventListener('abort', () => reject(signal.reason)),
    )
  })
  vi.mocked(measureVoice)
    .mockImplementationOnce(async (_j, signal) => {
      signals.push(signal)
      return new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason)),
      )
    })
    .mockRejectedValueOnce(new Error('模型损坏'))
  await expect(measurePair(mixed.pcm, vocal.pcm, new AbortController().signal)).rejects.toThrow(
    '模型损坏',
  )
  expect(signals).toHaveLength(2)
  expect(signals.every((s) => s.aborted)).toBe(true)
  expect(inspect).toHaveBeenCalledTimes(1)
})

it('用户取消时不发起第二次原生请求，重试只用新任务的测量', async () => {
  const controller = new AbortController()
  const pending = measurePair(mixed.pcm, vocal.pcm, controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(inspect).toHaveBeenCalledTimes(1)
  expect(vi.mocked(measureVoice).mock.calls.every(([, signal]) => signal.aborted)).toBe(true)
  await expect(measurePair(mixed.pcm, vocal.pcm, controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(inspect).toHaveBeenCalledTimes(1)
  const result = await measurePair(mixed.pcm, vocal.pcm, new AbortController().signal)
  expect(result.vocal.frames.world).toBe(vocal.world)
})

it('拒绝不同长度、同一缓冲和缺失的模型输出', async () => {
  const run = (second: Int16Array) => measurePair(mixed.pcm, second, new AbortController().signal)
  await expect(run(mixed.pcm.subarray(1))).rejects.toThrow()
  await expect(run(mixed.pcm.slice(1))).rejects.toThrow()
  await expect(run(mixed.pcm)).rejects.toThrow()
  expect(inspect).not.toHaveBeenCalled()
  vi.mocked(measureVoice).mockResolvedValueOnce({ ...vocal, articulation: undefined })
  await expect(run(vocal.pcm)).rejects.toThrow()
})
