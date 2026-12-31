import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { afterEach, expect, test, vi } from 'vitest'
import { loadModel, loadRuntime, preparePitch, retryPitch } from '../../../public/model.mjs'
import * as singing from '../../../public/pitch/singing.mjs'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const hash = (data) => createHash('sha256').update(data).digest('hex')

test('旧分轨线程命中新版模块时仍能预取分类器并传入待完成的请求', async () => {
  const fetch = vi.fn(async (url) => new Response(readFileSync(new URL(url))))
  vi.stubGlobal('fetch', fetch)
  const task = singing.loadClassifier()
  const create = vi.fn().mockRejectedValue(new Error('使用特征回退'))
  const samples = new Float32Array(16000).fill(0.03)
  const stems = { voice: samples, harmony: samples, bass: samples, rhythm: samples }
  await singing.detectSinging(stems, { InferenceSession: { create } }, null, null, task)
  const weights = await task
  expect(weights?.byteLength).toBe(3344347)
  expect(create.mock.calls[0]?.[0]).toBe(weights)
  expect(fetch).toHaveBeenCalledOnce()
})

test('运行库已缓存时，重试仍按小模型的流量续期并在计算前通知就绪', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('crypto', undefined)
  vi.stubGlobal('fetch', async (url) => {
    if (url.includes('.wasm')) {
      const runtime = new Uint8Array(14848852)
      runtime.set([0, 97, 115, 109])
      return new Response(runtime)
    }
    const bytes = readFileSync(new URL(url))
    if (!url.includes('basic')) return new Response(bytes)
    return new Response(
      new ReadableStream({
        start(controller) {
          let offset = 0
          const timer = setInterval(() => {
            controller.enqueue(bytes.subarray(offset, offset + 26000))
            offset += 26000
            if (offset >= bytes.length) {
              clearInterval(timer)
              controller.close()
            }
          }, 5000)
        },
      }),
    )
  })
  const progress = vi.fn()
  const loading = retryPitch(progress)
  await vi.advanceTimersByTimeAsync(35000)
  expect(progress).toHaveBeenLastCalledWith({ received: 15165942, total: 15214386 })
  await vi.advanceTimersByTimeAsync(10000)
  expect((await loading).basic.byteLength).toBe(230444)
  expect(progress).toHaveBeenLastCalledWith({ ready: true })
  expect(vi.getTimerCount()).toBe(0)
})

test('自动模式才预取歌声分类器，持续传输超过两分钟仍可用，缺失时保留音高模型', async () => {
  vi.useFakeTimers()
  let missing = false
  const fetch = vi.fn(async (url, { signal }) => {
    const bytes = readFileSync(new URL(url))
    if (!url.includes('yamnet')) return new Response(bytes)
    if (missing) return new Response('', { status: 404 })
    return new Response(
      new ReadableStream({
        start(controller) {
          let offset = 0
          const timer = setInterval(() => {
            controller.enqueue(bytes.subarray(offset, offset + 200000))
            offset += 200000
            if (offset >= bytes.length) {
              clearInterval(timer)
              controller.close()
            }
          }, 8000)
          signal.addEventListener('abort', () => {
            clearInterval(timer)
            controller.error(signal.reason)
          })
        },
      }),
    )
  })
  vi.stubGlobal('fetch', fetch)
  const finish = preparePitch(true)
  expect(fetch).toHaveBeenCalledTimes(3)
  await vi.advanceTimersByTimeAsync(118000)
  const result = finish()
  await vi.advanceTimersByTimeAsync(19000)
  expect((await result).classifier?.byteLength).toBe(3344347)
  missing = true
  const fallback = await preparePitch(true)()
  expect(Object.keys(fallback).sort()).toEqual(['basic', 'swift'])
  expect(vi.getTimerCount()).toBe(0)
})

test('提前获取音高模型，校验成功再交接，单项不可用不丢弃另一项', async () => {
  let failed = false
  const fetch = vi.fn(async (path, { cache }) => {
    const bytes = readFileSync(new URL(path))
    if (path.includes('swift') && (failed || cache === 'force-cache')) bytes[10] ^= 1
    return new Response(bytes)
  })
  vi.stubGlobal('fetch', fetch)
  const finish = preparePitch()
  expect(fetch).toHaveBeenCalledTimes(2)
  const first = await finish()
  expect(Object.keys(first).sort()).toEqual(['basic', 'swift'])
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(first.basic.byteLength).toBe(230444)
  expect(first.swift.byteLength).toBe(135090)
  failed = true
  const second = await preparePitch()()
  expect(fetch).toHaveBeenCalledTimes(6)
  expect(second.basic).toBeDefined()
  expect(second.swift).toBeUndefined()
})

test('短片分轨先结束时等候在途模型，超时后释放请求，不读第二遍损坏缓存', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(
    (path, { signal }) =>
      new Promise((resolve, reject) => {
        if (path.includes('swift')) {
          setTimeout(() => resolve(new Response(readFileSync(new URL(path)))), 800)
        } else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      }),
  )
  vi.stubGlobal('fetch', fetch)
  const finish = preparePitch()
  const result = finish()
  await vi.advanceTimersByTimeAsync(12000)
  expect((await result).basic).toBeUndefined()
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

test('交接时小模型仍有流量就继续，缓存 404 可以重新获取', async () => {
  vi.useFakeTimers()
  const fetch = vi.fn(async (url, { signal, cache }) => {
    if (url.includes('swift') && cache === 'force-cache') return new Response('', { status: 404 })
    const bytes = readFileSync(new URL(url))
    return new Response(
      new ReadableStream({
        start(controller) {
          let offset = 0
          const timer = setInterval(() => {
            controller.enqueue(bytes.subarray(offset, offset + 25000))
            offset += 25000
            if (offset >= bytes.length) {
              clearInterval(timer)
              controller.close()
            }
          }, 2000)
          signal.addEventListener('abort', () => {
            clearInterval(timer)
            controller.error(signal.reason)
          })
        },
      }),
    )
  })
  vi.stubGlobal('fetch', fetch)
  const finish = preparePitch()
  await vi.advanceTimersByTimeAsync(3000)
  const active = vi.fn()
  const done = finish(active)
  await vi.advanceTimersByTimeAsync(17800)
  const resources = await done
  expect(resources.swift?.byteLength).toBe(135090)
  expect(resources.basic?.byteLength).toBe(230444)
  expect(active).toHaveBeenCalled()
  expect(fetch).toHaveBeenCalledTimes(3)
  expect(vi.getTimerCount()).toBe(0)
})

function streamDownload() {
  vi.useFakeTimers()
  let controller
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        new ReadableStream({
          start(source) {
            controller = source
          },
        }),
      ),
  )
  return async (data, done = false) => {
    controller.enqueue(new TextEncoder().encode(data))
    if (done) controller.close()
    await vi.advanceTimersByTimeAsync(0)
  }
}

test('分片未完成时报告实收字节，空包和停传不续期，校验后才报告完成', async () => {
  const send = streamDownload()
  const post = vi.fn()
  const job = loadModel(post, 100, 100, [hash('a'.repeat(100))])
  await vi.advanceTimersByTimeAsync(120000)
  await send('a')
  expect(post).toHaveBeenLastCalledWith(0, 1)
  await vi.advanceTimersByTimeAsync(120000)
  await send('')
  expect(post).toHaveBeenCalledTimes(1)
  await send('a')
  expect(post).toHaveBeenLastCalledWith(0, 2)
  await send('a'.repeat(98), true)
  expect(new TextDecoder().decode(await job)).toBe('a'.repeat(100))
  expect(post).toHaveBeenLastCalledWith(12, 100)
})

test('模型已到齐但运行库仍在下载时也能报告活跃状态', async () => {
  const send = streamDownload()
  const post = vi.fn()
  const job = loadRuntime(post, 4, hash('\0asm'))
  await vi.advanceTimersByTimeAsync(120000)
  await send('\0a')
  expect(post).toHaveBeenCalledWith(2)
  await send('sm', true)
  expect(new Uint8Array(await job)).toEqual(Uint8Array.of(0, 97, 115, 109))
})

test('局域网没有 Web Crypto 时仍拒绝文件头损坏的运行库，重新获取可用副本', async () => {
  vi.stubGlobal('crypto', undefined)
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('oops'))
    .mockResolvedValueOnce(new Response('\0asm'))
  vi.stubGlobal('fetch', fetch)
  expect(new Uint8Array(await loadRuntime(undefined, 4))).toEqual(Uint8Array.of(0, 97, 115, 109))
  expect(fetch.mock.calls.map(([, init]) => init.cache)).toEqual(['force-cache', 'reload'])
})

test('超长分片停止读取，重试时不重复累计已下载字节，也不覆盖相邻片', async () => {
  const cancel = vi.fn()
  const progress = []
  vi.stubGlobal('fetch', async (url, { cache }) => {
    if (url.includes('voice-1')) return new Response('cd')
    if (cache === 'reload') return new Response('ab')
    return new Response(
      new ReadableStream({
        start(controller) {
          controller.enqueue(Uint8Array.of(1, 2))
          controller.enqueue(Uint8Array.of(3))
        },
        cancel,
      }),
    )
  })
  const job = loadModel((_, n) => progress.push(n), 4, 2, ['ab', 'cd'].map(hash))
  expect(new TextDecoder().decode(await job)).toBe('abcd')
  expect(cancel).toHaveBeenCalledOnce()
  expect(Math.max(...progress)).toBe(4)
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
})

test('缓存长度正确但内容过期时只重取受影响的分片，第二次仍损坏则拒绝', async () => {
  const requests = []
  const pieces = ['ab', 'cd', 'ef']
  const digests = pieces.map(hash)
  vi.stubGlobal('fetch', async (url, { cache }) => {
    const index = Number(url.match(/voice-(\d+)/)[1])
    requests.push([index, cache])
    const stale = index === 0 && cache === 'force-cache'
    return new Response(stale ? 'xy' : pieces[index])
  })
  const bytes = await loadModel(vi.fn(), 6, 2, digests)
  expect(new TextDecoder().decode(bytes)).toBe('abcdef')
  expect(requests.filter(([, cache]) => cache === 'reload')).toEqual([[0, 'reload']])
  pieces[1] = 'zz'
  await expect(loadModel(vi.fn(), 6, 2, digests)).rejects.toThrow('分轨资源不完整')
})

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
  const digests = Array.from({ length: 6 }, (_, i) => hash(Buffer.alloc(i === 5 ? 1 : 2, i)))
  const model = await loadModel((n) => progress.push(n), 11, 2, digests)
  expect(peak).toBe(4)
  expect(new Uint8Array(model)).toEqual(Uint8Array.of(0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5))
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
  expect(progress.at(-1)).toBe(12)
  expect(requests).toHaveLength(7)
  expect(requests).toContainEqual([1, 'reload'])
})

test('运行库命中旧的 404 时绕过缓存重取一次', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockResolvedValueOnce(new Response('\0asm'))
  vi.stubGlobal('fetch', fetch)
  expect(new Uint8Array(await loadRuntime(undefined, 4, hash('\0asm')))).toEqual(
    Uint8Array.of(0, 97, 115, 109),
  )
  expect(fetch.mock.calls.map(([, init]) => init.cache)).toEqual(['force-cache', 'reload'])
})

test('网络断开或站点缺少分片时只重新请求一次，不把错误页当模型', async () => {
  const request = vi.fn().mockRejectedValue(new Error('连接失败'))
  vi.stubGlobal('fetch', request)
  await expect(loadModel(vi.fn(), 2, 2)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(2)
  request.mockResolvedValue(new Response('', { status: 404 }))
  await expect(loadModel(vi.fn(), 2, 2)).rejects.toThrow()
  expect(request).toHaveBeenCalledTimes(4)
  expect(request.mock.calls.at(-1)[1].cache).toBe('reload')
})
