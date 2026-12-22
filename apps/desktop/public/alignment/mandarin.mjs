import * as ort from '../engine/ort.wasm.min.mjs'
import { features } from './features.mjs'

async function read(name, version, size) {
  const url = new URL('../engine/' + name + '?v=' + version, import.meta.url)
  for (const cache of ['force-cache', 'reload']) {
    const response = await fetch(url, { cache })
    if (!response.ok) break
    const bytes = await response.arrayBuffer()
    if (bytes.byteLength === size) return bytes
  }
  throw new Error('歌词对齐资源缺失')
}

async function load(progress) {
  const size = 16 * 1024 * 1024
  const buffer = new Uint8Array(62666860)
  let done = 0
  const part = async (i) => {
    const n = Math.min(size, buffer.length - i * size)
    const chunk = await read('mandarin-' + i + '.bin', '32e5f17cc9a77d48', n)
    buffer.set(new Uint8Array(chunk), i * size)
    progress(5 + 5 * ++done)
  }
  for (let i = 0; i < 4; i += 2) await Promise.all([part(i), part(i + 1)])
  return buffer
}

// 语音模型仅在用户选择逐字对齐时读取。分块首尾保留 1.24 秒的发音上下文。
export async function recognize(samples, progress) {
  ort.env.logLevel = 'error'
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = new URL('../engine/', import.meta.url).href
  const [model, dict, runtime] = await Promise.all([
    load(progress),
    read('mandarin-tokens.txt', '6fed8c6c248516f3', 13366),
    read('ort-wasm-simd-threaded.wasm', '1.31.1', 14848852),
  ])
  ort.env.wasm.wasmBinary = runtime
  const session = await ort.InferenceSession.create(model, {
    executionProviders: ['wasm'],
    logSeverityLevel: 3,
  })
  try {
    const time = Math.floor(samples.length / 160)
    const probs = new Float32Array(Math.floor(time / 4) * 1000)
    let head = 0
    for (let start = 0; start < time - 7; start += 600) {
      const from = Math.max(0, start - 124),
        length = Math.min(time, start + 724) - from
      const { log_probs: result } = await session.run({
        x: new ort.Tensor('float32', features(samples, from, length), [1, length, 80]),
        x_lens: new ort.Tensor('int64', BigInt64Array.of(BigInt(length)), [1]),
      })
      const left = (start - from) / 4
      const chunk = result.data.subarray(left * 1000, (left + 150) * 1000)
      probs.set(chunk, head)
      head += chunk.length
      progress(25 + Math.round((70 * (start + length - (start - from))) / time))
    }
    return { dictionary: new TextDecoder().decode(dict), probs: probs.subarray(0, head) }
  } finally {
    await session.release()
  }
}
