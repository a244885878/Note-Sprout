import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import * as ort from 'onnxruntime-web'
import {
  fundamental,
  boundaries,
  simultaneous,
} from '../../../electron/renderer/transcription/analysis/network'
import {
  articulationHints,
  heldVowel,
  newSyllable,
  classes,
} from '../../../electron/renderer/transcription/phrase/articulation'
import type { Spectrum } from '../../../electron/renderer/transcription/analysis/focus'
import { traceVoice } from '../../../electron/renderer/transcription/trace'
import { vowelChanges } from '../../../electron/renderer/transcription/phrase/vowels'
import { resample, spectrogram } from '../../../electron/renderer/transcription/analysis/features'

async function withModel(path: string, check: (model: ort.InferenceSession) => Promise<void>) {
  const bytes = await readFile(new URL(path, import.meta.url))
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ['wasm'] })
  try {
    await check(session)
  } finally {
    await session.release()
  }
}

it('实际离线模型可读，音高双精度与单精度置信度配对，跨块仍在原始时间轴', async () => {
  ort.env.wasm.numThreads = 1
  const pcm = Int16Array.from({ length: 20 * 22050 + 4500 }, (_, i) =>
    Math.round(8000 * Math.sin((2 * Math.PI * i * 440) / 22050)),
  )
  const audio = resample(pcm)
  await withModel('../../../public/pitch/swift-f0-0.3.0.onnx', async (session) => {
    const track = await fundamental(ort, session, audio)
    expect(track.length).toBe(2 * Math.floor(audio.length / 256))
    for (const sample of [8, 1249, 1250, 1252]) {
      expect(Math.abs(track[sample * 2]! - 69)).toBeLessThan(0.15)
      expect(track[sample * 2 + 1]).toBeGreaterThan(0.6)
    }
  })
  await withModel('../../../electron/models/syllables.onnx', async (session) => {
    const frames = 761
    const { syllables: result, articulation } = await boundaries(
      ort,
      session,
      new Float32Array(80 * frames).fill(-100),
    )
    expect(articulation.length).toBe(frames)
    expect(articulation.every((v) => v <= newSyllable)).toBe(true)
    expect(result.length).toBe(3 * frames)
    expect(result.every((v) => v >= 0 && v <= 1)).toBe(true)
  })
}, 30000)

function prob(frames: number, peak: (i: number) => number) {
  const x = new Float32Array(frames * classes)
  for (let i = 0; i < frames; i++) {
    const y = peak(i)
    x[classes * i + 1] = y
    x[classes * i + 2] = 1 - y
  }
  return x
}

it('只依据发音分布的变化程度做判断，慢变、短辅音和无上下文的两端分开处理', () => {
  const smooth = articulationHints(prob(45, (i) => Math.min(1, Math.max(0, 0.5 + (i - 20) / 12))))
  expect(smooth[20]).toBe(0)
  expect(smooth[6]).toBe(0)
  expect(smooth[39]).toBe(0)
  expect(smooth[8]).toBe(heldVowel)
  const sudden = prob(45, (i) => (i === 20 ? 0.01 : 0.99))
  expect(articulationHints(sudden)[20]).toBe(newSyllable)
  expect(articulationHints(prob(45, (i) => (i < 20 ? 0.975 : 0.025)))[20]).toBe(newSyllable)
  for (const value of [NaN, -1, 1.5, 0.25]) {
    const invalid = sudden.slice()
    invalid[0] = value
    expect(() => articulationHints(invalid)).toThrow('发音测量不完整')
  }
  expect(() => articulationHints(sudden.slice(1))).toThrow('发音测量不完整')
})

it('发音的交接和起声在跨块时使用同一绝对帧，丢失发音输出时不交付半份结果', async () => {
  const n = 1509
  const make = (broken = false, transposed = false) =>
    ({
      async run({ mel }: { mel: ort.Tensor }) {
        const length = mel.dims[1]!,
          start = Number(mel.data[0])
        const x = prob(length, (i) => +(i + start === 750))
        const y = Float32Array.from({ length: 3 * length }, (_, i) => +(i === 3 * (750 - start)))
        return {
          evidence: new ort.Tensor('float32', y, transposed ? [1, 3, length] : [1, length, 3]),
          phones:
            broken && start > 0 ? undefined : new ort.Tensor('float32', x, [1, length, classes]),
        }
      },
    }) as unknown as ort.InferenceSession
  const mel = Float32Array.from({ length: n * 80 }, (_, i) => Math.floor(i / 80))
  const { syllables, articulation } = await boundaries(ort, make(), mel)
  expect(syllables.indexOf(1)).toBe(750 * 3)
  expect(syllables.lastIndexOf(1)).toBe(750 * 3)
  expect(articulation[750]).toBe(newSyllable)
  expect(articulation[1500]).toBe(heldVowel)
  expect(articulation).toEqual(articulationHints(prob(n, (i) => +(i === 750))))
  await expect(boundaries(ort, make(false, true), mel)).rejects.toThrow('音符边界未完成')
  await expect(boundaries(ort, make(true), mel)).rejects.toThrow('发音测量不完整')
})

it('真实边界模型未识别同音换字时，独立的静音与两侧基频仍支持再起声', async () => {
  const engine = 'demucs-web/fft'
  const spectrum: Spectrum = await import(/* @vite-ignore */ engine)
  await withModel('../../../electron/models/syllables.onnx', async (session) => {
    for (const gap of [0, 60, 75, 80, 90, 100, 150]) {
      const active = (t: number) => t < 500 - gap || t >= 500
      let phase = 0
      const pcm = Int16Array.from({ length: 22050 }, (_, i) => {
        if (!active(i / 22.05)) return 0
        phase += (2 * Math.PI * 440) / 22050
        return Math.round(9000 * Math.sin(phase))
      })
      const mel = spectrogram(resample(pcm), spectrum)
      const { syllables, articulation } = await boundaries(ort, session, mel)
      const world = Int32Array.from({ length: 200 }, (_, i) => (active(i * 5) ? 6900 : 0))
      const swift = Float32Array.from({ length: 124 }, (_, i) =>
        active(Math.floor(i / 2) * 16) ? (i % 2 ? 0.95 : 69) : 0,
      )
      const { notes } = traceVoice(
        { pcm, world, swift, syllables, articulation, changes: vowelChanges(mel, syllables) },
        [[0, 1000, 69, 78]],
      )
      expect(
        notes.map((n) => n[2]),
        '间隔 ' + gap + ' ms',
      ).toEqual(gap ? [69, 69] : [69])
      if (gap) {
        expect(Math.abs(notes[0]![1] - (500 - gap))).toBeLessThanOrEqual(10)
        expect(Math.abs(notes[1]![0] - 500)).toBeLessThanOrEqual(25)
      }
    }
  })
}, 30000)

it('同一时间的两个持续音跨分析窗仍可同时读到，保留末尾不足一帧的采样', async () => {
  ort.env.wasm.numThreads = 1
  const pcm = Int16Array.from({ length: 3 * 22050 + 17 }, (_, i) => {
    const t = (i * 2 * Math.PI) / 22050
    return Math.round(8400 * Math.sin(220 * t) + 7000 * Math.sin(392 * t))
  })
  await withModel('../../../public/pitch/basic-pitch-0.4.0.onnx', async (session) => {
    const output = await simultaneous(ort, session, pcm)
    expect(output.length).toBe(176 * Math.ceil(pcm.length / 256))
    for (const frame of [40, 139, 140, 182]) {
      for (const key of [57, 67])
        expect(output[frame * 88 + key - 21]).toBeGreaterThan(output[frame * 88 + 51 - 21]! + 50)
    }
  })
  const missing = {
    async run() {
      return {}
    },
  } as unknown as ort.InferenceSession
  await expect(simultaneous(ort, missing, pcm)).rejects.toThrow('多音高测量不完整')
}, 30000)

it('与原生人声测量共用高音范围，短句越过 860 Hz 时不把高音漏掉或折低八度', async () => {
  ort.env.wasm.numThreads = 1
  // 每段用独立相位，检查稳定位置，保留边缘的过渡窗。
  const hz = [440, 880, 987.77, 440]
  const samples = Int16Array.from({ length: 22050 }, (_, i) => {
    const time = i / 22050
    const frequency = hz[Math.floor(time * 4)]!
    const phase = 2 * Math.PI * frequency * (time % 0.25)
    return Math.round(7600 * Math.sin(phase) + 2400 * Math.sin(2 * phase))
  })
  await withModel('../../../public/pitch/swift-f0-0.3.0.onnx', async (model) => {
    const track = await fundamental(ort, model, resample(samples))
    for (const [i, midi] of [69, 81, 83, 69].entries()) {
      const at = 2 * Math.round((i * 250 + 125) / 16)
      expect(Math.abs(track[at]! - midi)).toBeLessThan(0.25)
      expect(track[at + 1]!).toBeGreaterThan(0.6)
    }
  })
})
