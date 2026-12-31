import { afterEach, expect, test, vi } from 'vitest'
import { recover } from '../../../src/transcribe/layers/residual'

afterEach(() => {
  vi.unstubAllGlobals()
})

function source(length: number) {
  const voice = Float32Array.from(
    { length },
    (_, i) =>
      0.32 * Math.sin((2 * Math.PI * 237 * i) / 44100) +
      0.14 * Math.sin((2 * Math.PI * 1318 * i) / 44100),
  )
  const left = voice.map((x) => x + 5000 / 32767)
  const right = voice.map((x) => x - 2000 / 32767)
  const data = new ArrayBuffer(44 + Math.floor(length / 2) * 4)
  const samples = new DataView(data, 44)
  for (let i = 0; i < samples.byteLength; i += 4) {
    samples.setInt16(i, 5000, true)
    samples.setInt16(i + 2, -2000, true)
  }
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      async decodeAudioData() {
        return {
          duration: length / 44100,
          length,
          numberOfChannels: 2,
          getChannelData: (n: number) => (n ? right : left),
        }
      }
    },
  )
  return { voice, file: new Blob(), backing: new Blob([data]) }
}

test.each([44100, 44101, 44105])(
  '旧曲人声的分析窗与首次导入相同，整对和半对边界都不漂移（%i 采样）',
  async (length) => {
    const { voice, file, backing } = source(length)
    const take = await recover(file, backing, new AbortController().signal)
    expect(take!.voice.length).toBe(Math.floor((length * 8000) / 44100))
    let first = 0,
      worst = 0
    for (const [i, v] of take!.voice.entries()) {
      const end = Math.floor(((i + 1) * 44100) / 8000)
      const avg = voice.subarray(first, end).reduce((sum, x) => sum + x, 0) / (end - first)
      if (i && i < take!.voice.length - 1) worst = Math.max(worst, Math.abs(v - avg))
      first = end
    }
    expect(worst).toBeLessThan(0.0001)
    expect(take!.band.every((v) => Math.abs(v - 1500 / 32767) < 1e-7)).toBe(true)
    expect(take!.voice.every(Number.isFinite)).toBe(true)
  },
)

test('逐字对齐仍使用 16 kHz 整对均值，伴奏长度不匹配时不尝试更新旧曲', async () => {
  const { voice, file, backing } = source(44100)
  const signal = new AbortController().signal
  const take = await recover(file, backing, signal, 16000)
  expect(take!.voice.length).toBe(16000)
  let first = 0,
    worst = 0
  for (const [i, v] of take!.voice.entries()) {
    const end = 2 * Math.floor(((i + 1) * 22050) / 16000)
    const expected = voice.subarray(first, end).reduce((sum, x) => sum + x, 0) / (end - first)
    worst = Math.max(worst, Math.abs(expected - v))
    first = end
  }
  expect(worst).toBeLessThan(1e-6)
  expect(await recover(file, backing.slice(0, -4), signal)).toBeUndefined()
})
