// SwiftF0 0.3.0 (MIT) https://pypi.org/project/swift-f0/0.3.0/
// 原始模型取自 swift_f0/model.onnx，SHA-256 6385e8c2ebc3872e82c9ff5946228de44cd3be77a750ea53698b7dbfe94b0a22
import * as ort from '../engine/ort.wasm.min.mjs'

const hop = 256
const block = 1250
const scalar = (value) => new ort.Tensor('float32', Float32Array.of(value), [])

async function read(resources, name) {
  if (resources) {
    if (!resources[name]) throw new Error('音高分析资源不可用')
    return resources[name]
  }
  // 恢复旧谱不经过分轨线程，仍需单独加载并校验。
  const { loadPitch, loadRuntime } = await import('../model.mjs?v=3')
  return name === 'runtime' ? loadRuntime() : loadPitch(name)
}

// 复用分轨的本地 WASM。新导入和从伴奏还原的旧曲都从同一 8 kHz 采样原点开始。
export async function estimate(pcm, deadline = Infinity, instrumental = false, resources) {
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = new URL('../engine/', import.meta.url).href
  const [model, runtime] = await Promise.all([read(resources, 'swift'), read(resources, 'runtime')])
  ort.env.wasm.wasmBinary = runtime
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const size = Math.floor((pcm.length * 2) / hop)
  const result = new Float32Array(size * 2)
  try {
    // 每块保留两端感受野，裁掉重叠帧。控制六分钟音频的频谱内存，避免分块接缝。
    for (let start = 0; start < size; start += block) {
      // WASM 连续推理时可能来不及触发 Worker 定时器。整条基频必须完整，
      // 一旦超时就由调用方回退，不能把后半首留成静音。
      if (performance.now() >= deadline) throw new Error('基频分析超时')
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
        fmin: scalar(instrumental ? 50 : 70),
        fmax: scalar(instrumental ? 1350 : 860),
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

// Spotify Basic Pitch 0.4.0 (Apache-2.0) https://github.com/spotify/basic-pitch
// 原版 icassp_2022/nmp.onnx，SHA-256 2c3c1d144bfa61ad236e92e169c13535c880469a12a047d4e73451f2c059a0ec
// 仅检查有歧义的片段。每次取 172 帧，丢掉两端各 16 帧，按整曲的绝对
// 采样位置插值，不能因分段、跳过静音或不足一窗而累计偏移。
async function observe(session, pcm, ranges, deadline) {
  if (performance.now() >= deadline) return
  const step = 140
  const pad = 16
  const frames = Math.ceil((pcm.length * 22050) / (8000 * hop))
  const map = new Uint8Array(2 * 88 * frames)
  const windows = new Set()
  for (const [start, end] of ranges) {
    const first = Math.max(0, Math.floor(((start - 0.05) * 22050) / (hop * step)))
    const last = Math.min(frames, Math.ceil(((end + 0.05) * 22050) / hop))
    for (let i = first * step; i < last; i += step) windows.add(i)
  }
  const outputs = ['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2']
  const samples = new Float32Array(43844)
  const input = new ort.Tensor('float32', samples, [1, samples.length, 1])
  for (const at of windows) {
    // 复核只用于有证据的窗口。预算耗尽时返回已完成部分，未测区域保持空白。
    if (performance.now() >= deadline) break
    for (let i = 0; i < samples.length; i++) {
      const pos = ((i + (at - pad) * hop) * 8000) / 22050
      const left = Math.floor(pos)
      const x = pcm[left] ?? 0
      samples[i] = x + ((pcm[left + 1] ?? 0) - x) * (pos - left)
    }
    const result = await session.run({ 'serving_default_input_2:0': input }, outputs)
    for (const [channel, name] of outputs.entries()) {
      const tensor = result[name]
      const offset = 88 * (channel * frames + at)
      const size = 88 * Math.min(step, frames - at)
      for (let i = 0; i < size; i++) map[offset + i] = Math.round(255 * tensor.data[88 * pad + i])
      tensor.dispose()
    }
  }
  return map
}

// estimate 成功后复用同一 Worker 和 WASM，不引入另一份运行时。
export async function verifyKeys(
  voice,
  harmony,
  singing,
  instrumental,
  deadline = Infinity,
  resources,
) {
  const model = await read(resources, 'basic')
  if (performance.now() >= deadline) return {}
  const session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  try {
    const voiceModel = singing.length ? await observe(session, voice, singing, deadline) : undefined
    const harmonyModel = instrumental.length
      ? await observe(session, harmony, instrumental, deadline)
      : undefined
    return { voiceModel, harmonyModel }
  } finally {
    await session.release()
  }
}
