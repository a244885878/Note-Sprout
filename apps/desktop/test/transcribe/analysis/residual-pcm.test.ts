import { afterEach, expect, test, vi } from 'vitest'
import { recover, recoverPcm } from '../../../src/transcribe/layers/residual'

afterEach(() => {
  vi.unstubAllGlobals()
})

const signal = new AbortController().signal

function decoded(left: Float32Array, right?: Float32Array) {
  const decodeAudioData = vi.fn(async () => ({
    length: left.length,
    duration: left.length / 44100,
    numberOfChannels: right ? 2 : 1,
    getChannelData: (channel: number) => (channel ? right : left),
  }))
  vi.stubGlobal(
    'OfflineAudioContext',
    class {
      decodeAudioData = decodeAudioData
    },
  )
  return decodeAudioData
}

test.each([1, 2, 30, 44100, 44101, 44105])(
  '直写 PCM 与旧版 22.05 kHz 浮点轨逐字节相同（%i 采样）',
  async (length) => {
    // 30 个采样的秒数乘回 22050 略小于 15，保留旧版向下取整的边界。
    const left = Float32Array.from({ length }, (_, i) => Math.sin(i / 13))
    decoded(
      left,
      left.map((x, i) => x / 2 + Math.cos(i / 31)),
    )
    const file = new Blob()
    const backing = new Blob([
      Uint8Array.from({ length: 44 + 4 * Math.floor(length / 2) }, (_, i) => i * 17),
    ])
    const old = await recover(file, backing, signal, 22050)
    const expected = new DataView(new ArrayBuffer(old!.voice.length * 2))
    old!.voice.forEach((sample, i) =>
      expected.setInt16(2 * i, Math.max(-32768, Math.min(32767, Math.round(sample * 32768))), true),
    )
    const pcm = await recoverPcm(file, backing, signal)
    expect(pcm?.byteLength).toBe(2 * Math.floor((length / 44100) * 22050))
    expect(Buffer.from(pcm!).equals(Buffer.from(expected.buffer))).toBe(true)
  },
)

test('单声道限幅、小端、半整数舍入和末帧都正确，丢弃落单采样', async () => {
  decoded(Float32Array.of(1, 1, -1, -1, 0.5, 0.5, -0.25, -0.25, 1))
  const wave = new DataView(new ArrayBuffer(44 + 16))
  wave.setInt16(44, -32767, true)
  wave.setInt16(48, 32767, true)
  // (0.5 - 1 / 65534) * 32768 在转为 Float32 前略小于 16383.5。
  wave.setInt16(52, 1, true)
  const pcm = await recoverPcm(new Blob(), new Blob([wave.buffer]), signal)
  expect([...new Uint8Array(pcm!)]).toEqual([255, 127, 0, 128, 0, 64, 0, 224])
})

test('六分钟整允许导出，不分配额外浮点轨，多一个采样即拒绝', async () => {
  const length = 360 * 44100
  const input = new Float32Array(length + 1)
  input[length - 1] = 0.5
  const backing = new Blob([new ArrayBuffer(44 + length * 2)])
  const file = new Blob()
  decoded(input)
  expect(await recoverPcm(file, backing, signal)).toBeUndefined()
  decoded(input.subarray(0, length))
  const allocate = vi.fn()
  vi.stubGlobal('Float32Array', allocate)
  const pcm = await recoverPcm(file, backing, signal)
  expect(allocate).not.toHaveBeenCalled()
  expect(pcm?.byteLength).toBe(length)
  expect(new DataView(pcm!).getInt16(length - 2, true)).toBe(8192)
})

test('伴奏多一帧或少一帧都拒绝', async () => {
  decoded(new Float32Array(9))
  for (const frames of [3, 5]) {
    const backing = new Blob([new ArrayBuffer(44 + frames * 4)])
    expect(await recoverPcm(new Blob(), backing, signal)).toBeUndefined()
  }
})

test('预先取消不读取文件，解码中取消不再读取伴奏', async () => {
  const file = new Blob()
  const backing = new Blob([new ArrayBuffer(48)])
  const read = vi.spyOn(file, 'arrayBuffer')
  const band = vi.spyOn(backing, 'arrayBuffer')
  const pending = new AbortController()
  const decode = decoded(new Float32Array(2))
  await expect(recoverPcm(file, backing, AbortSignal.abort())).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(read).not.toHaveBeenCalled()
  const original = decode.getMockImplementation()!
  decode.mockImplementationOnce(() => {
    pending.abort()
    return original()
  })
  await expect(recoverPcm(file, backing, pending.signal)).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(band).not.toHaveBeenCalled()
})
