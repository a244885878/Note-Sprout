import { afterEach, expect, it, vi } from 'vitest'
import { isReview } from '../../../electron/host/review/reviewRequest'
import { inspect, runEnhancement } from '../../../electron/renderer/import/review'
import type { EnhancementTask } from '../../../src/importer/enhance/enhanceCore'

const api = vi.hoisted(() => ({ review: vi.fn(), cancelReview: vi.fn(), web: vi.fn() }))
vi.mock('../../../electron/renderer/playback/audio', () => ({ studio: () => api }))
vi.mock('../../../src/importer/enhance/runEnhancement', () => ({ runEnhancement: api.web }))
afterEach(() => vi.resetAllMocks())

const task = (): EnhancementTask => ({
  pcm: new ArrayBuffer(44100),
  notes: [[0, 600, 67, 90]],
  mode: 'performance',
})

it('在主进程拒绝非完整的 PCM 视图、越界音符、重叠、异常任务编号与未知模式', () => {
  const job = {
    id: 1,
    pcm: new Int16Array(22050),
    notes: new Int32Array([0, 500, 69, 75, 500, 1000, 70, 64]),
    mode: 'layers',
  }
  expect(isReview(job)).toBe(true)
  for (const part of [
    { id: 0 },
    { id: 1.25 },
    { mode: 'constructor' },
    { mode: '__proto__' },
    { pcm: new Uint16Array(22050) },
    { pcm: new Int16Array(360 * 22050 + 1) },
    { pcm: new Int16Array(new SharedArrayBuffer(44100)) },
    { pcm: job.pcm.subarray(1) },
    { notes: job.notes.subarray(4) },
    { notes: new Int32Array(32004) },
    ...[
      [0, 29, 69, 75],
      [0, 1001, 69, 75],
      [0, 100, 69, 75, 99, 200, 72, 75],
      [0, 50, 109, 65],
      [0, 50, 69, 128],
    ].map((fields) => ({ notes: Int32Array.from(fields) })),
  ])
    expect(isReview({ ...job, ...part })).toBe(false)
})

it('整轨基频不传曲谱，截断结果和错用逐音协议都不能进入修谱', async () => {
  const pcm = new Int16Array(22051)
  const job = { id: 1, mode: 'contour', notes: new Int32Array(), pcm }
  expect(isReview(job)).toBe(true)
  expect(isReview({ ...job, notes: new Int32Array([0, 100, 69, 80]) })).toBe(false)
  expect(isReview({ ...job, mode: 'pitch' })).toBe(false)
  const run = () => inspect('contour', pcm, [], new AbortController().signal)
  api.review.mockResolvedValueOnce(new Int32Array(200)).mockResolvedValueOnce(new Int32Array(201))
  await expect(run()).rejects.toThrow('长度')
  expect(await run()).toHaveLength(201)
  expect(api.web).not.toHaveBeenCalled()
})

it('将复核结果还原为导入流程要求的四列，按原样保留输入谱和 PCM', async () => {
  const input = task()
  const original = input.pcm
  api.review.mockResolvedValue(new Int32Array([67, 88, 600, 0]))
  await expect(runEnhancement(input, new AbortController().signal)).resolves.toEqual([
    [67, 88, 600, 0],
  ])
  expect(isReview(api.review.mock.calls[0]![0])).toBe(true)
  expect(input.pcm).toBe(original)
  expect(input.notes).toEqual([[0, 600, 67, 90]])
  expect(api.web).not.toHaveBeenCalled()
})

it('子进程异常和无效长度可走原流程，用户取消与任务替换不会启动第二次分析', async () => {
  api.web.mockResolvedValue('原流程')
  api.review
    .mockRejectedValueOnce(new Error())
    .mockResolvedValueOnce(new Int32Array(3))
    .mockResolvedValueOnce(null)
  const controller = new AbortController()
  for (let i = 0; i < 2; i++)
    await expect(runEnhancement(task(), controller.signal)).resolves.toBe('原流程')
  await expect(runEnhancement(task(), controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  api.review.mockImplementationOnce(
    () => new Promise((resolve) => api.cancelReview.mockImplementationOnce(() => resolve(null))),
  )
  const pending = runEnhancement(task(), controller.signal)
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
  expect(api.cancelReview).toHaveBeenCalledTimes(1)
  expect(api.cancelReview).toHaveBeenCalledWith(api.review.mock.calls[3]![0].id)
  await expect(runEnhancement(task(), controller.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(api.review).toHaveBeenCalledTimes(4)
  expect(api.web).toHaveBeenCalledTimes(2)
})
