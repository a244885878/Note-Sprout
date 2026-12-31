import { afterEach, expect, test, vi } from 'vitest'
import { pianoStrokes } from '../../../src/importer/performance/pianoLevels'
import type { Phrasing } from '../../../src/library/score/phrasing'

vi.mock('../../../src/piano/sound/sound', () => ({
  createPlayer: () => ({
    volume: { value: 0 },
    setRecording: vi.fn(),
    playDemo: vi.fn(),
  }),
}))

const notes: Phrasing = Array.from({ length: 5 }, (_, i) => [i * 10000, i * 10000 + 200, 60, 71])
const backing = new DataView(new ArrayBuffer(4))
afterEach(() => vi.unstubAllGlobals())

function offline(cores: number, capacity = Infinity) {
  const jobs: (() => void)[] = []
  let active = 0
  vi.stubGlobal('navigator', { hardwareConcurrency: cores })
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      constructor(
        readonly channels: number,
        readonly frames: number,
      ) {
        if (active >= capacity) throw new DOMException('渲染资源不足', 'NotSupportedError')
      }
      startRendering() {
        active++
        const value = (jobs.length + 1) / 10
        return new Promise((resolve) => {
          jobs.push(() => {
            active--
            const pcm = new Float32Array(this.frames).fill(value)
            resolve({ getChannelData: () => pcm })
          })
        })
      }
    },
  )
  return jobs
}

test('不同片段逆序完成时，仍按原曲顺序测量，下一组不会提前占用渲染资源', async () => {
  const jobs = offline(16)
  const ready = pianoStrokes(notes, undefined, new AbortController().signal, backing)
  expect(jobs).toHaveLength(4)
  for (const i of [3, 1, 2]) jobs[i]!()
  await Promise.resolve()
  expect(jobs).toHaveLength(4)
  jobs[0]!()
  await vi.waitFor(() => expect(jobs).toHaveLength(5))
  jobs[4]!()
  const result = await ready
  expect(result).toHaveLength(5)
  for (const [i, hit] of result.entries())
    expect(hit.attack).toBeCloseTo(20 * Math.log10((i + 1) / 10), 4)
})

test('少核设备和无分轨的测量串行进行，取消当前批次后不再启动下一批', async () => {
  for (const [cores, samples, count] of [
    [2, backing, 1],
    [8, undefined, 1],
    [4, backing, 2],
  ] as const) {
    const jobs = offline(cores)
    const controller = new AbortController()
    const ready = pianoStrokes(notes, undefined, controller.signal, samples)
    expect(jobs).toHaveLength(count)
    controller.abort()
    await expect(ready).rejects.toMatchObject({ name: 'AbortError' })
    jobs.forEach((finish) => finish())
    expect(jobs).toHaveLength(count)
  }
})

test('设备的并发上限低于核数预估时，等待在途片段，只重试失败的片段并降为串行', async () => {
  const jobs = offline(8, 2)
  const ready = pianoStrokes(notes, undefined, new AbortController().signal, backing)
  expect(jobs).toHaveLength(2)
  jobs[1]!()
  jobs[0]!()
  for (let i = 2; i < 5; i++) {
    await vi.waitFor(() => expect(jobs).toHaveLength(i + 1))
    jobs[i]!()
  }
  const hits = await ready
  expect(hits).toHaveLength(5)
  for (const [i, hit] of hits.entries())
    expect(hit.attack).toBeCloseTo(20 * Math.log10((i + 1) / 10), 4)
})

test('串行也无法创建上下文时返回失败，不无限重试', async () => {
  const jobs = offline(8, 0)
  await expect(
    pianoStrokes(notes, undefined, new AbortController().signal, backing),
  ).rejects.toMatchObject({ name: 'NotSupportedError' })
  expect(jobs).toHaveLength(0)
})
