import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { run } from '../../../../electron/renderer/transcription/trial/run'
import { analysisTimeout } from '../../../../src/transcribe/pipeline/resources'
import { pair } from '../engine/fixture'

const job = () => ({ recording: pair(500), samples: new DataView(new ArrayBuffer(44144), 44) })
const mock = vi.hoisted(() => ({
  send: vi.fn(),
  end: vi.fn(),
  workers: [] as Worker[],
}))
vi.mock('../../../../electron/renderer/transcription/trial/score.worker?worker&inline', () => ({
  default: class {
    constructor() {
      mock.workers.push(this as unknown as Worker)
    }
    postMessage = mock.send
    terminate = mock.end
  },
}))
beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
  mock.workers.length = 0
  vi.resetAllMocks()
})

it('整曲测量按所有权移交，收到结果后释放 Worker、定时器和取消监听', async () => {
  const controller = new AbortController()
  const input = job()
  const pending = run(input, controller.signal)
  const [payload, buffers] = mock.send.mock.calls[0]!
  expect(payload).toBe(input)
  expect(buffers).toHaveLength(15)
  expect(new Set(buffers).size).toBe(15)
  expect(buffers).toContain(input.samples.buffer)
  for (const { frames } of Object.values(input.recording))
    for (const item of Object.values(frames)) expect(buffers).toContain(item.buffer)
  const result = { ok: true }
  const worker = mock.workers[0]!
  worker.onmessage!(new MessageEvent('message', { data: result }))
  await expect(pending).resolves.toBe(result)
  controller.abort()
  expect(mock.end).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it('未开始时取消不会创建线程，运行时取消后丢弃迟到结果', async () => {
  const controller = new AbortController()
  const res = run(job(), controller.signal)
  controller.abort()
  mock.workers[0]!.onmessage?.(new MessageEvent('message', { data: { notes: [] } }))
  await expect(res).rejects.toMatchObject({ name: 'AbortError' })
  await expect(run(job(), controller.signal)).rejects.toMatchObject({ name: 'AbortError' })
  expect(mock.workers).toHaveLength(1)
  expect(mock.end).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['timeout', 'clone', 'empty', 'worker', 'message'])(
  '失败可恢复并释放线程 %s',
  async (kind) => {
    if (kind === 'clone')
      mock.send.mockImplementationOnce(() => {
        throw Error('clone')
      })
    const pending = run(job(), new AbortController().signal)
    const w = mock.workers[0]!
    if (kind === 'timeout') vi.advanceTimersByTime(analysisTimeout)
    if (kind === 'empty') w.onmessage!(new MessageEvent('message', { data: null }))
    if (kind === 'worker') w.onerror!(new Event('error') as ErrorEvent)
    if (kind === 'message') w.onmessageerror!(new MessageEvent('messageerror'))
    await expect(pending).rejects.toThrow()
    expect(vi.getTimerCount()).toBe(0)
    expect(mock.end).toHaveBeenCalledTimes(1)
  },
)
