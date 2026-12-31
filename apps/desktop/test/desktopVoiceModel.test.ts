import { readFile } from 'node:fs/promises'
import { expect, it } from 'vitest'
import * as ort from 'onnxruntime-web'
import { fundamental, boundaries } from '../electron/renderer/transcription/network'
import { resample } from '../electron/renderer/transcription/features'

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
  await withModel('../public/pitch/swift-f0-0.3.0.onnx', async (session) => {
    const track = await fundamental(ort, session, audio)
    expect(track.length).toBe(2 * Math.floor(audio.length / 256))
    for (const sample of [8, 1249, 1250, 1252]) {
      expect(Math.abs(track[sample * 2]! - 69)).toBeLessThan(0.15)
      expect(track[sample * 2 + 1]).toBeGreaterThan(0.6)
    }
  })
  await withModel('../electron/models/syllables.onnx', async (session) => {
    const frames = 761
    const result = await boundaries(ort, session, new Float32Array(80 * frames).fill(-100))
    expect(result.length).toBe(3 * frames)
    expect(result.every((v) => v >= 0 && v <= 1)).toBe(true)
  })
}, 30000)
