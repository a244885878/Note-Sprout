// SwiftF0 0.3.0 (MIT) https://pypi.org/project/swift-f0/0.3.0/
// 原始模型取自 swift_f0/model.onnx，SHA-256 6385e8c2ebc3872e82c9ff5946228de44cd3be77a750ea53698b7dbfe94b0a22
import * as ort from '../engine/ort.wasm.min.mjs'

const hop = 256
const block = 1250
const scalar = (value) => new ort.Tensor('float32', Float32Array.of(value), [])

// 复用分轨的本地 WASM。新导入和从伴奏还原的旧曲都从同一 8 kHz 采样原点开始。
export async function estimate(pcm) {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = new URL('../engine/', import.meta.url).href
  const read = async (path) => {
    const response = await fetch(new URL(path, import.meta.url), { cache: 'force-cache' })
    if (!response.ok) throw new Error('音高分析资源不可用')
    return response.arrayBuffer()
  }
  const [model, runtime] = await Promise.all([
    read('swift-f0-0.3.0.onnx'),
    read('../engine/ort-wasm-simd-threaded.wasm?v=1.31.1'),
  ])
  ort.env.wasm.wasmBinary = runtime
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const size = Math.floor((pcm.length * 2) / hop)
  const result = new Float32Array(size * 2)
  try {
    // 每块保留两端感受野，裁掉重叠帧。控制六分钟音频的频谱内存，避免分块接缝。
    for (let start = 0; start < size; start += block) {
      const left = Math.max(0, start - 11)
      const end = Math.min(start + block, size)
      const right = Math.min(size, end + 10)
      const samples = new Float32Array((right - left) * hop)
      for (let i = 0, j = (left * hop) / 2; i < samples.length; i += 2, j++) {
        samples[i] = pcm[j]
        samples[i + 1] = (pcm[j] + (pcm[j + 1] ?? pcm[j])) / 2
      }
      const { pitch, confidence } = await session.run({
        audio: new ort.Tensor('float32', samples, [1, samples.length]),
        fmin: scalar(70),
        fmax: scalar(860),
      })
      for (let i = start; i < end; i++) {
        const hz = pitch.data[i - left]
        result[2 * i] = hz > 0 ? 69 + 12 * Math.log2(hz / 440) : 0
        result[2 * i + 1] = confidence.data[i - left]
      }
    }
    return result
  } finally {
    await session.release()
  }
}
