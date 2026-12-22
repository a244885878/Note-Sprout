import { afterEach, expect, test, vi } from 'vitest'
import { loadModel } from '../../public/model.mjs'

afterEach(() => vi.unstubAllGlobals())

test('分轨分片限制并发，乱序返回仍能拼接，损坏的缓存只重试一次', async () => {
  const progress = [],
    requests = []
  let active = 0,
    peak = 0
  vi.stubGlobal('fetch', async (url, { cache }) => {
    const index = Number(url.match(/voice-(\d+)/)[1])
    requests.push([index, cache])
    peak = Math.max(peak, ++active)
    await new Promise((done) => setTimeout(done, index === 0 ? 12 : 0))
    active--
    const truncated = index === 1 && cache === 'force-cache'
    return new Response(Uint8Array.from({ length: truncated || index === 5 ? 1 : 2 }, () => index))
  })
  const model = await loadModel((n) => progress.push(n), 11, 2)
  expect(peak).toBe(4)
  expect(new Uint8Array(model)).toEqual(Uint8Array.of(0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5))
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
  expect(progress.at(-1)).toBe(12)
  expect(requests).toHaveLength(7)
  expect(requests).toContainEqual([1, 'reload'])
})

test('网络断开或站点缺少分片时中止，不把错误页当模型', async () => {
  const request = vi.fn().mockRejectedValue(new Error('连接失败'))
  vi.stubGlobal('fetch', request)
  await expect(loadModel(vi.fn(), 2, 2)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(2)
  request.mockResolvedValue(new Response('', { status: 404 }))
  await expect(loadModel(vi.fn(), 2, 2)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(3)
})
