import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { separate, SeparationError, type ImportOptions } from '../../src/transcribe/separate'

vi.mock('../../src/transcribe/audio', () => ({
  maxAudioBytes: 64 * 1024 * 1024,
  maxAudioSeconds: 360,
  checkDuration: async () => 5,
}))

const source = new File(['测试'], '例子.wav')
const options: ImportOptions = { mode: 'song', progress: vi.fn(), store: vi.fn() }

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('location', new URL('https://example.test/room/'))
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return { duration: 5, numberOfChannels: 1, getChannelData: () => new Float32Array(16) }
      }
    },
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

test('浏览器拒绝启动分轨线程时仍可重新识别', async () => {
  vi.stubGlobal(
    'Worker',
    class {
      constructor() {
        throw new DOMException('不可用', 'SecurityError')
      }
    },
  )
  await expect(separate(source, new AbortController().signal, options)).rejects.toBeInstanceOf(
    SeparationError,
  )
  expect(vi.getTimerCount()).toBe(0)
  expect(options.store).not.toHaveBeenCalled()
})

test('整段静音能区分于网络故障，退出线程并允许重新选文件', async () => {
  const terminate = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
      onmessage?: (e: { data: { error: string } }) => void
      postMessage() {
        this.onmessage?.({ data: { error: 'silent' } })
      }
    },
  )
  const job = separate(source, new AbortController().signal, options)
  await expect(job).rejects.toThrow('这段音频里没有声音')
  await expect(job).rejects.not.toBeInstanceOf(SeparationError)
  expect(terminate).toHaveBeenCalledOnce()
  expect(vi.getTimerCount()).toBe(0)
  expect(options.store).not.toHaveBeenCalled()
})

test('首次转交声道失败会释放线程、超时和取消监听，保留重试入口', async () => {
  const terminate = vi.fn()
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
      postMessage() {
        throw new DOMException('传输失败', 'DataCloneError')
      }
    },
  )
  const controller = new AbortController()
  await expect(separate(source, controller.signal, options)).rejects.toBeInstanceOf(SeparationError)
  expect(terminate).toHaveBeenCalledTimes(1)
  expect(vi.getTimerCount()).toBe(0)
  controller.abort()
  expect(terminate).toHaveBeenCalledTimes(1)
  expect(options.store).not.toHaveBeenCalled()
})
