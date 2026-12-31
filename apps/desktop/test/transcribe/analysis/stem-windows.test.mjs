import { expect, test } from 'vitest'
import { standaloneIspec } from 'demucs-web/processor'
import { getHannWindow, ifft } from 'demucs-web/fft'
import { CONSTANTS } from 'demucs-web/constants'
import { silentWindow, stemWindows, spectrumReader } from '../../../public/stem-windows.mjs'

const { TRAINING_SAMPLES: length, MODEL_SPEC_BINS: bins, MODEL_SPEC_FRAMES: frames } = CONSTANTS

test('时频合成复用同一块内存，首尾补零、频点顺序和窗函数与原分轨器逐点一致', () => {
  const spectrum = Float32Array.from(
    { length: 4 * bins * frames },
    (_, i) => Math.sin(i * 0.016) + 0.03 * Math.cos(i * 0.0113),
  )
  const block = (i) => spectrum.subarray(i * bins * frames, (i + 1) * bins * frames)
  const expected = standaloneIspec(
    { leftReal: block(0), leftImag: block(1), rightReal: block(2), rightImag: block(3) },
    length,
  )
  const read = spectrumReader(CONSTANTS, ifft, getHannWindow)
  const left = read(spectrum, 0)
  expect(
    Buffer.from(left.buffer, left.byteOffset, left.byteLength).equals(
      Buffer.from(expected.left.buffer),
    ),
  ).toBe(true)
  const right = read(spectrum, 1)
  expect(right.buffer).toBe(left.buffer)
  expect(
    Buffer.from(right.buffer, right.byteOffset, right.byteLength).equals(
      Buffer.from(expected.right.buffer),
    ),
  ).toBe(true)
})

// 按旧版先合并全曲再降采样。奇数步长和不足一窗的尾段是最容易错位的位置。
function reference(total, size, stride, channel) {
  const out = new Float32Array(total),
    weights = new Float32Array(total)
  for (let start = 0; start < total; start += stride) {
    const take = Math.min(size, total - start)
    const values = channel(start)
    for (let j = 0; j < take; j++) {
      const w = Math.fround(Math.min(1, j / (stride * 0.5), (take - j) / (stride * 0.5)))
      out[start + j] += w * values[j]
      weights[start + j] += w
    }
  }
  return out.map((x, i) => (weights[i] ? x / weights[i] : 0))
}

const pcm = (x) => Math.round(32767 * Math.max(-1, Math.min(1, x)))

test('静音窗保留重叠的尾响和时间位置，不跳过任一声道的微弱采样', () => {
  const n = 882 * 5 + 1
  const a = new Float32Array(n)
  const b = new Float32Array(n)
  const output = stemWindows(a, b, 'song', 1764, 1323)
  const run = () => new Float32Array(1764).fill(0.25)
  output.append(0, run)
  for (const start of [1323, 2646, 3969]) {
    const x = a.subarray(start, start + 1764)
    const y = b.subarray(start, start + 1764)
    expect(silentWindow(x, y)).toBe(true)
    y[y.length - 1] = -1e-9
    expect(silentWindow(x, y)).toBe(false)
    y[y.length - 1] = 0
    x[0] = 1e-9
    expect(silentWindow(x, y)).toBe(false)
    x[0] = 0
    output.append(start, () => x)
  }
  const bytes = new DataView(output.finish(false).wav)
  expect(bytes.byteLength).toBe(44 + 4 * Math.floor(n / 2))
  expect(bytes.getInt16(44 + 2 * 1500, true)).toBeLessThan(0)
  expect(bytes.getInt16(44 + 2 * 1764, true)).toBe(0)
  expect(output.tracks.voice).toHaveLength(800)
  expect(output.tracks.voice.subarray(320).every((sample) => sample === 0)).toBe(true)
})

test.each([1, 25, 2067, 2068, 2756, 4134, 8123, 12004])(
  '流式分轨 %i 个样本与全曲合并得到相同的伴奏、四条识别轨和器乐素材',
  (total) => {
    const size = 2756,
      stride = 2067
    const channel = (start, k) =>
      Float32Array.from(
        { length: size },
        (_, i) => 0.8 * Math.sin(i * 0.0765 + start * 0.017 + k * 0.072),
      )
    const expected = Array.from({ length: 8 }, (_, k) =>
      reference(total, size, stride, (start) => channel(start, k)),
    )
    const input = [channel(312, 2), channel(55, 1)].map((x) =>
      Float32Array.from({ length: total }, (_, i) => x[i % size]),
    )
    for (const instrumental of [false, true]) {
      const writer = stemWindows(...input, 'auto', size, stride)
      for (let start = 0; start < total; start += stride)
        writer.append(start, (k) => channel(start, k))
      const { wav, bed, center } = writer.finish(instrumental)
      expect(wav.byteLength).toBe(44 + Math.floor(total / 2) * 4)
      const bytes = new DataView(wav)
      for (const [index, key] of ['rhythm', 'bass', 'harmony', 'voice'].entries()) {
        let from = 0
        const target = Float32Array.from({ length: Math.floor((total * 8000) / 44100) }, (_, i) => {
          const end = Math.floor(((i + 1) * 44100) / 8000)
          let value = 0
          for (let j = from; j < end; j++)
            value += expected[index * 2][j] + expected[index * 2 + 1][j]
          const sample = value / (2 * (end - from))
          from = end
          return sample
        })
        expect(writer.tracks[key]).toEqual(target)
      }
      if (!instrumental) {
        expect(bed).toBeUndefined()
        expect(center).toBeUndefined()
      }
      const frames = Math.floor(total / 2)
      for (let k = 0; k < 2; k++) {
        const y = input[k],
          v = expected[k + 6],
          h = expected[k + 4]
        const actual = Int16Array.from({ length: frames }, (_, i) =>
          bytes.getInt16(44 + 4 * i + 2 * k, true),
        )
        const target = Int16Array.from(actual, (_, i) => {
          const j = i * 2
          const sum = y[j] + y[j + 1]
          return pcm((instrumental ? sum : sum - v[j] - v[j + 1]) / 2)
        })
        expect(actual).toEqual(target)
        if (instrumental)
          expect(bed.filter((_, i) => i % 2 === k)).toEqual(
            Int16Array.from(actual, (_, i) => {
              const j = i * 2
              return pcm((h[j] + h[j + 1] + v[j] + v[j + 1]) / 2)
            }),
          )
      }
      if (instrumental && writer.tracks.voice.some((x) => Math.abs(x) > 0.01)) {
        expect(center).toEqual(
          Int16Array.from({ length: frames }, (_, i) => {
            const j = i * 2,
              l = expected[6],
              r = expected[7]
            return pcm((l[j] + l[j + 1] + r[j] + r[j + 1]) / 4)
          }),
        )
      } else expect(center).toBeUndefined()
    }
  },
)
