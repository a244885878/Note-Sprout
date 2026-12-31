import { afterEach, expect, test, vi } from 'vitest'
import { samples } from './grand'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

function slowSamples() {
  vi.useFakeTimers()
  const data = samples()
  let stream: ReadableStreamDefaultController<Uint8Array>
  const request = vi.fn((_url: string, init: RequestInit) =>
    Promise.resolve(
      new Response(
        new ReadableStream<Uint8Array>({
          start(controller) {
            stream = controller
            init.signal!.addEventListener('abort', () => controller.error(init.signal!.reason))
          },
        }),
      ),
    ),
  )
  vi.stubGlobal('fetch', request)
  return {
    request,
    chunk: async (from: number, until: number) => {
      stream.enqueue(data.slice(Math.floor(from * data.length), Math.floor(until * data.length)))
      if (until === 1) stream.close()
      await vi.advanceTimersByTimeAsync(0)
    },
  }
}

test('仅有分段读取接口时，慢速采样也可持续到下载完成', async () => {
  vi.stubGlobal('TransformStream', undefined)
  const { prepareGrand } = await import('../../../src/piano/sound/grand')
  const { request, chunk } = slowSamples()
  const loading = prepareGrand(undefined, { waitForDownload: true })
  await vi.advanceTimersByTimeAsync(12000)
  await chunk(0, 0.5)
  await vi.advanceTimersByTimeAsync(12000)
  expect(request.mock.calls[0]![1].signal!.aborted).toBe(false)
  await chunk(0.5, 1)
  expect(await loading).toBe(true)
})

test('导入持续收到采样时超过十五秒仍能复核，等待手弹的请求先返回且不打断下载', async () => {
  const { prepareGrand, grandLayer } = await import('../../../src/piano/sound/grand')
  const { request, chunk } = slowSamples()
  const progress = vi.fn()
  const loading = prepareGrand(new AbortController().signal, {
    waitForDownload: true,
    onProgress: progress,
  })
  const preview = prepareGrand(new AbortController().signal)
  await chunk(0, 0.25)
  await vi.advanceTimersByTimeAsync(10000)
  await chunk(0.25, 0.75)
  await vi.advanceTimersByTimeAsync(6100)
  expect(await preview).toBe(false)
  expect(grandLayer(60, 71)).toBeUndefined()
  expect(request.mock.calls[0]![1].signal!.aborted).toBe(false)
  await chunk(0.75, 1)
  expect(await loading).toBe(true)
  const bytes = samples().length
  expect(progress).toHaveBeenCalledWith(Math.floor(bytes * 0.75), bytes)
  expect(request).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
})

test('备用琴已启播时，晚到的采样只在下一次开弹生效，不在半句中自动换琴', async () => {
  const { prepareGrand, grandLayer, activateGrand } = await import('../../../src/piano/sound/grand')
  const { request, chunk } = slowSamples()
  const controller = new AbortController()
  const playing = prepareGrand(controller.signal)
  await vi.advanceTimersByTimeAsync(9000)
  await chunk(0, 0.45)
  await vi.advanceTimersByTimeAsync(6100)
  expect(await playing).toBe(false)
  expect(await prepareGrand(controller.signal)).toBe(false)
  await chunk(0.45, 1)
  // 下载结束后还需异步核对摘要。校验完成前后的琴声都要等到显式启播才切换。
  await vi.waitFor(() => {
    expect(grandLayer(60, 71)).toBeUndefined()
    expect(activateGrand()).toBe(true)
  })
  expect(grandLayer(60, 71)).toBe('normal')
  expect(await prepareGrand()).toBe(true)
  expect(request).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
})

test('只有实际收到的数据才能延长下载，卡住后停止并允许重试', async () => {
  const { prepareGrand } = await import('../../../src/piano/sound/grand')
  const { request, chunk } = slowSamples()
  const job = prepareGrand(undefined, { waitForDownload: true })
  await vi.advanceTimersByTimeAsync(12000)
  await chunk(0, 0.5)
  await vi.advanceTimersByTimeAsync(14000)
  await chunk(0.5, 0.5)
  expect(request.mock.calls[0]![1].signal!.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1000)
  expect(await job).toBe(false)
  expect(request.mock.calls[0]![1].signal!.aborted).toBe(true)
  const next = prepareGrand()
  await chunk(0, 1)
  expect(await next).toBe(true)
  expect(vi.getTimerCount()).toBe(0)
})

test('非人声不读大音色库，下载失败、返回网页或缺失一声道时保持全键盘钢琴，可重试', async () => {
  const { prepareGrand, grandLayer, usesGrand } = await import('../../../src/piano/sound/grand')
  const bytes = samples()
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error('断网'))
    .mockResolvedValueOnce(new Response('<html>404</html>'))
    .mockResolvedValueOnce(new Response(bytes.slice(0, -2)))
    .mockResolvedValueOnce(new Response(bytes))
  vi.stubGlobal('fetch', request)
  expect(usesGrand([{}, { expression: {} }])).toBe(false)
  expect(usesGrand([{ expression: { backingDb: -25 } }])).toBe(true)
  expect(request).not.toHaveBeenCalled()
  for (let n = 0; n < 3; n++) {
    expect(await prepareGrand()).toBe(false)
    expect(grandLayer(60, 72)).toBeUndefined()
  }
  expect(await prepareGrand()).toBe(true)
  expect(await prepareGrand()).toBe(true)
  expect(request).toHaveBeenCalledTimes(4)
  expect([38, 84].map((key) => grandLayer(key, 75))).toEqual([undefined, undefined])
  expect([56, 57, 77, 78].map((v) => grandLayer(60, v))).toEqual([
    'gentle',
    'normal',
    'normal',
    'firm',
  ])
})

test('采样长度和索引正确但 PCM 有损坏时不启用，重试绕过损坏缓存', async () => {
  const { prepareGrand, grandLayer } = await import('../../../src/piano/sound/grand')
  const bad = samples()
  bad.fill(255, 164000, 168000)
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(bad))
    .mockResolvedValueOnce(new Response(samples()))
  vi.stubGlobal('fetch', request)
  expect(await prepareGrand()).toBe(false)
  expect(grandLayer(60, 71)).toBeUndefined()
  expect(await prepareGrand()).toBe(true)
  expect(request.mock.calls[1]![1].cache).toBe('reload')
  expect(grandLayer(60, 71)).toBe('normal')
})

test('试听和复核共用下载，取消一个不打断另一个，全部取消立即释放请求', async () => {
  const { prepareGrand } = await import('../../../src/piano/sound/grand')
  const fetch = vi.fn(
    (_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) =>
        init.signal!.addEventListener('abort', () => reject(init.signal!.reason), { once: true }),
      ),
  )
  vi.stubGlobal('fetch', fetch)
  const a = new AbortController(),
    b = new AbortController()
  const first = prepareGrand(a.signal)
  const second = prepareGrand(b.signal)
  expect(fetch).toHaveBeenCalledTimes(1)
  a.abort()
  await expect(first).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch.mock.calls[0]![1].signal!.aborted).toBe(false)
  b.abort()
  await expect(second).rejects.toMatchObject({ name: 'AbortError' })
  expect(fetch.mock.calls[0]![1].signal!.aborted).toBe(true)
  vi.useFakeTimers()
  const next = prepareGrand()
  await vi.advanceTimersByTimeAsync(15000)
  expect(await next).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(2)
})

test('旧谱复核失败后同次选曲不再等待，换歌后能重试', async () => {
  const { prepareGrand } = await import('../../../src/piano/sound/grand')
  const fetch = vi
    .fn()
    .mockRejectedValueOnce(new Error('断网'))
    .mockResolvedValueOnce(new Response(samples()))
  vi.stubGlobal('fetch', fetch)
  const signal = new AbortController().signal
  expect(await prepareGrand(signal)).toBe(false)
  expect(await prepareGrand(signal)).toBe(false)
  expect(fetch).toHaveBeenCalledTimes(1)
  expect(await prepareGrand(new AbortController().signal)).toBe(true)
  expect(fetch).toHaveBeenCalledTimes(2)
})
