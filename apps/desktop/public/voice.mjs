// 独立线程只接收已解码的声道。所有运行文件均从站点自身的静态目录加载。
import * as ort from './engine/ort.wasm.min.mjs'
import { DemucsProcessor } from './engine/processor.js'

const post = (progress) => globalThis.postMessage({ progress })
const rate = 44100

function downsample(track, length) {
  const samples = new Float32Array(Math.floor((length * 8000) / rate))
  let from = 0
  for (let i = 0; i < samples.length; i++) {
    const end = Math.floor(((i + 1) * rate) / 8000)
    let value = 0
    for (let j = from; j < end; j++) value += track.left[j] + track.right[j]
    samples[i] = value / (2 * (end - from))
    from = end
  }
  return samples
}

// 原音减去人声，输出 22.05 kHz 双声道 PCM。六分钟以内的伴奏不超过 32 MB。
function backing(left, right, vocals) {
  const frames = Math.floor(left.length / 2)
  const buffer = new ArrayBuffer(44 + frames * 4)
  const bytes = new DataView(buffer)
  const label = (at, word) => {
    for (let i = 0; i < word.length; i++) bytes.setUint8(at + i, word.charCodeAt(i))
  }
  label(0, 'RIFF')
  bytes.setUint32(4, buffer.byteLength - 8, true)
  label(8, 'WAVEfmt ')
  bytes.setUint32(16, 16, true)
  bytes.setUint16(20, 1, true)
  bytes.setUint16(22, 2, true)
  bytes.setUint32(24, rate / 2, true)
  bytes.setUint32(28, rate * 2, true)
  bytes.setUint16(32, 4, true)
  bytes.setUint16(34, 16, true)
  label(36, 'data')
  bytes.setUint32(40, frames * 4, true)
  for (const [channel, audio, voice] of [
    [0, left, vocals.left],
    [1, right, vocals.right],
  ]) {
    for (let i = 0; i < frames; i++) {
      const j = i * 2
      const value = (audio[j] + audio[j + 1] - voice[j] - voice[j + 1]) * 0.5
      bytes.setInt16(
        44 + i * 4 + channel * 2,
        Math.round(Math.max(-1, Math.min(1, value)) * 32767),
        true,
      )
    }
  }
  return buffer
}
globalThis.onmessage = async ({ data: { left, right } }) => {
  try {
    ort.env.wasm.numThreads = 1
    ort.env.wasm.wasmPaths = new URL('./engine/', import.meta.url).href
    const model = new Uint8Array(180534758)
    const size = 16 * 1024 * 1024
    for (let i = 0; i * size < model.length; i++) {
      const result = await fetch('./engine/voice-' + i + '.bin')
      if (!result.ok) throw new Error()
      const chunk = await result.arrayBuffer()
      if (chunk.byteLength !== Math.min(size, model.length - i * size)) throw new Error()
      model.set(new Uint8Array(chunk), i * size)
      post(Math.round((12 * (i * size + chunk.byteLength)) / model.length))
    }
    const engine = new DemucsProcessor({
      ort,
      sessionOptions: { executionProviders: ['wasm'] },
      onProgress: ({ currentSegment }) =>
        post(14 + Math.floor((82 * currentSegment) / Math.ceil(left.length / 257985))),
    })
    await engine.loadModel(model.buffer)
    post(14)
    const stems = await engine.separate(left, right)
    const voice = downsample(stems.vocals, left.length)
    const rhythm = downsample(stems.drums, left.length)
    const bass = downsample(stems.bass, left.length)
    const harmony = downsample(stems.other, left.length)
    const wav = backing(left, right, stems.vocals)
    globalThis.postMessage({ voice, rhythm, bass, harmony, wav }, [
      voice.buffer,
      rhythm.buffer,
      bass.buffer,
      harmony.buffer,
      wav,
    ])
  } catch {
    globalThis.postMessage({ error: true })
  }
}
