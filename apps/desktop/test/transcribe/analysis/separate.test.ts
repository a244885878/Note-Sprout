import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  separate,
  SeparationError,
  type ImportOptions,
} from '../../../src/transcribe/pipeline/separate'

const { pitchRequest } = vi.hoisted(() => ({ pitchRequest: vi.fn() }))
vi.mock('../../../src/transcribe/pipeline/vocal.worker?worker&inline', () => ({
  default: class {
    terminate() {}
    onmessage?: (message: { data: { sheet: { bpm: number } } }) => void
    postMessage(message: unknown, transfer: Transferable[]) {
      pitchRequest(structuredClone(message, { transfer }))
      this.onmessage?.({ data: { sheet: { bpm: 92 } } })
    }
  },
}))

vi.mock('../../../src/transcribe/pipeline/audio', () => ({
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

test.each(['取消', '停传'])(
  '同一百分比内持续收到数据时继续分轨，%s 后终止原线程',
  async (action) => {
    const terminate = vi.fn()
    const controller = new AbortController()
    let report: (received: number) => void
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate
        onmessage?: (e: { data: { progress: number; received: number; total: number } }) => void
        postMessage() {
          report = (received) => this.onmessage?.({ data: { progress: 0, received, total: 1000 } })
        }
      },
    )
    const job = separate(source, controller.signal, options)
    const failure =
      action === '取消'
        ? expect(job).rejects.toMatchObject({ name: 'AbortError' })
        : expect(job).rejects.toBeInstanceOf(SeparationError)
    for (const n of [1, 2, 3]) {
      await vi.advanceTimersByTimeAsync(179000)
      report!(n)
      expect(terminate).not.toHaveBeenCalled()
      expect(options.progress).toHaveBeenLastCalledWith(0, { received: n, total: 1000 })
    }
    if (action === '取消') controller.abort()
    else await vi.advanceTimersByTimeAsync(180000)
    await failure
    expect(terminate).toHaveBeenCalledOnce()
    expect(options.store).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  },
)

function finishSeparation(resources?: Record<string, ArrayBuffer>) {
  const terminate = vi.fn()
  let delayed: (() => void) | undefined
  vi.stubGlobal(
    'Worker',
    class {
      terminate = terminate
      onmessage?: (message: { data: unknown }) => void
      postMessage() {
        const send = this.onmessage
        delayed = () =>
          send?.({
            data: {
              voice: new Float32Array(4),
              bass: new Float32Array(4),
              harmony: new Float32Array(4),
              rhythm: new Float32Array(4),
              wav: new ArrayBuffer(18),
              resources,
            },
          })
        delayed()
      }
    },
  )

  return { terminate, late: () => delayed?.() }
}

test.each([0, 97])('进度 %i 取消后不再转交数据，迟到的消息也不能写入伴奏', async (stage) => {
  const mock = finishSeparation()
  const controller = new AbortController()
  const job = separate(source, controller.signal, {
    ...options,
    progress(value) {
      if (value === stage) controller.abort()
    },
  })
  await expect(job).rejects.toMatchObject({ name: 'AbortError' })
  mock.late()
  expect(pitchRequest).not.toHaveBeenCalled()
  expect(options.store).not.toHaveBeenCalled()
  expect(mock.terminate).toHaveBeenCalledTimes(stage === 0 ? 0 : 1)
  expect(vi.getTimerCount()).toBe(0)
})

test('音高分析接手分轨已校验的运行库和权重，资源不写入谱面或伴奏', async () => {
  const resources = {
    runtime: Uint8Array.of(0, 97, 115, 109).buffer,
    swift: Uint8Array.of(1, 2).buffer,
    basic: Uint8Array.of(3, 4).buffer,
  }
  const before = structuredClone(resources)
  finishSeparation(resources)
  const result = await separate(source, new AbortController().signal, options)
  expect(pitchRequest.mock.calls[0]![0].resources).toEqual(before)
  expect(Object.values(resources).map((x) => x.byteLength)).toEqual([0, 0, 0])
  expect(result).toEqual({ bpm: 92 })
  expect(options.store).toHaveBeenCalledWith(expect.objectContaining({ size: 18 }))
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
