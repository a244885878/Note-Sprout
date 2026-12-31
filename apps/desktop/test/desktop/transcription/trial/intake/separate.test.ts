import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { separate, SeparationError } from '../../../../../src/transcribe/pipeline/separate'

const { primary, legacy, prepareLead } = vi.hoisted(() => ({
  primary: vi.fn(),
  legacy: vi.fn(),
  prepareLead: vi.fn(),
}))
vi.mock('../../../../../src/transcribe/pipeline/lead/route', () => ({ primary, prepareLead }))
vi.mock('../../../../../src/transcribe/pipeline/vocal.worker?worker&inline', () => ({
  default: class {
    terminate() {}
    onmessage?: (message: { data: unknown }) => void
    postMessage(input: unknown, transfer: Transferable[]) {
      this.onmessage?.({ data: legacy(structuredClone(input, { transfer })) })
    }
  },
}))
vi.mock('../../../../../src/transcribe/pipeline/audio', () => ({
  maxAudioBytes: 64 * 1024 * 1024,
  maxAudioSeconds: 360,
  checkDuration: async () => 5,
}))
vi.mock('../../../../../src/transcribe/pitch/pitch', () => ({ clearSolo: () => false }))

const source = new File(['测试'], '原音.wav')
const store = vi.fn()
const progress = vi.fn()
const call = (
  controller = new AbortController(),
  mode: 'song' | 'auto' | 'instrumental' = 'auto',
) => separate(source, controller.signal, { mode, progress, store })
const audio = {
  duration: 5,
  numberOfChannels: 1,
  sampleRate: 44100,
  getChannelData: () => new Float32Array(1024),
}

let instrument = false
let out: ReturnType<typeof parts>
function parts() {
  return {
    voice: new Float32Array(400),
    harmony: new Float32Array(400),
    bass: new Float32Array(400),
    rhythm: new Float32Array(400),
    wav: new ArrayBuffer(88),
    resources: { runtime: new ArrayBuffer(64) },
  }
}
beforeEach(() => {
  instrument = false
  out = parts()
  vi.useFakeTimers()
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('location', new URL('app://test/studio/'))
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return audio
      }
    },
  )
  vi.stubGlobal(
    'Worker',
    class {
      terminate() {}
      onmessage?: (message: { data: unknown }) => void
      postMessage() {
        this.onmessage?.({ data: instrument ? { ...out, bed: new Int16Array(22) } : out })
      }
    },
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  vi.resetAllMocks()
})

it.each(['song', 'auto'] as const)(
  '分轨后首选完整声学输入，旧稿完全无音也能交付 %s',
  async (mode) => {
    legacy.mockReturnValue({ error: 'voice' })
    const current = { bpm: 109, melodyVersion: 5 }
    primary.mockResolvedValue(current)
    const controller = new AbortController()
    await expect(call(controller, mode)).resolves.toBe(current)
    expect(prepareLead).toHaveBeenCalledExactlyOnceWith(audio)
    expect(prepareLead).toHaveBeenCalledBefore(primary)
    expect(primary).toHaveBeenCalledExactlyOnceWith(
      {
        original: source,
        audio,
        backing: expect.objectContaining({ size: 88 }),
        stems: { voice: out.voice, bass: out.bass, harmony: out.harmony, rhythm: out.rhythm },
      },
      controller.signal,
    )
    expect(legacy).not.toHaveBeenCalled()
    expect(store).toHaveBeenCalledTimes(1)
    expect(store.mock.calls[0]![0]).toBe(primary.mock.calls[0]![0].backing)
    expect(vi.getTimerCount()).toBe(0)
  },
)

it('失败后只回退一次，可用的分轨和资源移交给原分析线程', async () => {
  primary.mockRejectedValue(new Error('未通过核验'))
  legacy.mockReturnValue({ sheet: { bpm: 96 } })
  await expect(call()).resolves.toEqual({ bpm: 96 })
  expect(primary).toHaveBeenCalledOnce()
  expect(legacy).toHaveBeenCalledOnce()
  expect(legacy.mock.calls[0]![0].voice).toHaveLength(400)
  expect(legacy.mock.calls[0]![0].resources.runtime.byteLength).toBe(64)
  expect(store).toHaveBeenCalledOnce()
})

it('两种定谱都失败时不保留错误伴奏', async () => {
  primary.mockRejectedValue(new Error('无明确信号'))
  legacy.mockReturnValue({ error: 'voice' })
  await expect(call()).rejects.toBeInstanceOf(SeparationError)
  expect(store).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['resolve', 'reject'])('取消时忽略迟到的结果，不回退也不存伴奏 %s', async (mode) => {
  const c = new AbortController()
  legacy.mockReturnValue({ sheet: { bpm: 90 } })
  let finish!: () => void
  primary.mockImplementation(
    () =>
      new Promise((resolve, reject) => {
        finish = () => (mode === 'resolve' ? resolve({ bpm: 115 }) : reject(Error('已停')))
      }),
  )
  const job = call(c)
  await vi.advanceTimersByTimeAsync(0)
  expect(primary).toHaveBeenCalledOnce()
  c.abort()
  finish()
  await expect(job).rejects.toMatchObject({ name: 'AbortError' })
  await vi.advanceTimersByTimeAsync(0)
  expect(store).not.toHaveBeenCalled()
  expect(legacy).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it.each(['auto', 'instrumental'] as const)(
  '纯器乐使用完整旧路径，不进入主唱测量 %s',
  async (mode) => {
    instrument = true
    legacy.mockReturnValue({ sheet: { instrumental: true }, wav: new ArrayBuffer(256) })
    await expect(call(new AbortController(), mode)).resolves.toMatchObject({ instrumental: true })
    expect(primary).not.toHaveBeenCalled()
    expect(prepareLead).toHaveBeenCalledTimes(mode === 'auto' ? 1 : 0)
    expect(legacy).toHaveBeenCalledOnce()
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ size: 256 }))
  },
)
