import { afterEach, expect, test, vi } from 'vitest'
import { samples } from './grand'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

test('非人声不读大音色库，下载失败、返回网页或缺失一声道时保持全键盘钢琴，可重试', async () => {
  const { prepareGrand, grandLayer, usesGrand } = await import('../src/piano/grand')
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

test('试听和复核共用下载，取消一个不打断另一个，全部取消立即释放请求', async () => {
  const { prepareGrand } = await import('../src/piano/grand')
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
  const { prepareGrand } = await import('../src/piano/grand')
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
