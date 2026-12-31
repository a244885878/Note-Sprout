import type { Phrasing } from '../../../../src/library/score/phrasing'
import { centered, directEnergy, focus, type Spectrum } from './focus'
import { resample, spectrogram } from './features'
import { articulationHints, classes } from '../phrase/articulation'
import { vowelChanges } from '../phrase/vowels'
import type { Measurements } from './frames'

type Runtime = typeof import('onnxruntime-web')
type Session = import('onnxruntime-web').InferenceSession
type Resources = {
  loadRuntime: () => Promise<ArrayBuffer>
  loadPitch: (name: 'swift' | 'basic') => Promise<ArrayBuffer>
}

export type Job = { base: string; pcm: Int16Array } & (
  { side: Int16Array; notes: Phrasing } | { side?: never; notes?: never }
)
export type Evidence = Pick<
  Measurements,
  'swift' | 'direct' | 'syllables' | 'changes' | 'articulation' | 'polyphony'
>

async function loadEstimator(base: string) {
  const response = await fetch(base + 'electron/models/syllables.onnx')
  if (!response.ok) throw new Error('人声模型未安装')
  const data = await response.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const id = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  if (id !== '64e06453e31314339982f31bce801e92620f3f5469ddc74c87eda908667ddd86')
    throw new Error('人声模型校验失败')
  return data
}

// 保留完整的 16 kHz 输入。按绝对帧截取中心，不能让模型输入补边改变
// 句首、句尾或整曲时间。单位为 MIDI 和 0–1 置信度。
export async function fundamental(ort: Runtime, session: Session, voice: Float32Array) {
  const frames = Math.floor(voice.length / 256)
  const out = new Float32Array(frames * 2)
  const scalar = (value: number) => new ort.Tensor('float32', Float32Array.of(value), [])
  for (let i = 0; i < frames; i += 1250) {
    const first = Math.max(0, i - 11),
      end = Math.min(i + 1250, frames)
    const x = voice.subarray(first * 256, Math.min(end + 10, frames) * 256)
    const { pitch, confidence } = await session.run({
      audio: new ort.Tensor('float32', x, [1, x.length]),
      fmin: scalar(70),
      // 与 native/analysis/voice.cpp 中 WORLD 的上限一致。
      // 过低的上限会让 880 Hz 等高音丢失用于双路核对的置信度。
      fmax: scalar(1050),
    })
    // SwiftF0 0.3.0 的频率是双精度，置信度是单精度。按模型实际
    // 输出核对两条轨的完整帧数，避免把缺失的一段当作无声。
    if (
      !(pitch?.data instanceof Float64Array) ||
      !(confidence?.data instanceof Float32Array) ||
      pitch.data.length !== x.length / 256 ||
      confidence.data.length !== pitch.data.length
    )
      throw new Error('基频测量未完成')
    for (let j = i; j < end; j++) {
      const hz = pitch.data[j - first]!
      out[2 * j] = hz > 0 ? 69 + 12 * Math.log2(hz / 440) : 0
      out[2 * j + 1] = confidence.data[j - first]!
    }
  }
  return out
}

function frameShape(dims: readonly number[], frames: number, width: number) {
  return dims.length === 3 && dims[0] === 1 && dims[1] === frames && dims[2] === width
}

// Basic Pitch 在初稿中只听 8 kHz 的候选片段。桌面复核直接读取分轨的
// 22.05 kHz 波形，保留同时发声的键和各自起音。相邻块只取中心 140 帧。
export async function simultaneous(ort: Runtime, session: Session, pcm: Int16Array) {
  const frames = Math.ceil(pcm.length / 256)
  const tracks = new Uint8Array(frames * 88 * 2)
  const outputs = ['StatefulPartitionedCall:1', 'StatefulPartitionedCall:2']
  const samples = new Float32Array(43844)
  const input = new ort.Tensor('float32', samples, [1, samples.length, 1])
  try {
    for (let i = 0; i < frames; i += 140) {
      const first = (i - 16) * 256
      for (let j = 0; j < samples.length; j++) samples[j] = (pcm[first + j] ?? 0) / 32768
      const result = await session.run({ 'serving_default_input_2:0': input }, outputs)
      try {
        for (const [channel, name] of outputs.entries()) {
          const t = result[name]
          if (
            !t ||
            !frameShape(t.dims, 172, 88) ||
            !(t.data instanceof Float32Array) ||
            t.data.length !== 172 * 88
          )
            throw new Error('多音高测量不完整')
          const from = 88 * (channel * frames + i)
          const size = 88 * Math.min(140, frames - i)
          for (let j = 0; j < size; j++) {
            const value = t.data[16 * 88 + j]!
            if (!(value >= 0 && value <= 1)) throw new Error('多音高测量不完整')
            tracks[from + j] = Math.round(255 * value)
          }
        }
      } finally {
        for (const tensor of Object.values(result)) tensor.dispose()
      }
    }
  } finally {
    input.dispose()
  }
  return tracks
}

// 每 15 秒一段，前后各听一秒。把发音分布拼回同一条时间线后再比较，
// 防止分块处的瞬态被误认为换字。只有三路起收声测量和变化标记传出。
export async function boundaries(ort: Runtime, session: Session, features: Float32Array) {
  const frames = features.length / 80
  const syllables = new Float32Array(frames * 3)
  const speech = new Float32Array(frames * classes)
  for (let i = 0; i < frames; i += 750) {
    const l = Math.max(0, i - 50),
      r = Math.min(frames, i + 800)
    const x = features.subarray(l * 80, r * 80)
    const { evidence, phones } = await session.run({
      mel: new ort.Tensor('float32', x, [1, r - l, 80]),
    })
    if (
      !(evidence?.data instanceof Float32Array) ||
      !frameShape(evidence.dims, r - l, 3) ||
      evidence.data.length !== 3 * (r - l)
    )
      throw new Error('音符边界未完成')
    if (
      !(phones?.data instanceof Float32Array) ||
      !frameShape(phones.dims, r - l, classes) ||
      phones.data.length !== classes * (r - l)
    )
      throw new Error('发音测量不完整')
    const start = i - l,
      end = Math.min(i + 750, r) - l
    syllables.set(evidence.data.subarray(start * 3, end * 3), i * 3)
    speech.set(phones.data.subarray(start * classes, end * classes), i * classes)
  }
  return { syllables, articulation: articulationHints(speech) }
}

export async function analyze({ base, pcm, side, notes }: Job): Promise<Evidence> {
  // 开发态和发行包均只从应用自身加载。下载失败、取消或缺片均不返回半首谱。
  const [ort, spectrum, resources]: [Runtime, Spectrum, Resources] = await Promise.all([
    import(/* @vite-ignore */ base + 'engine/ort.wasm.min.mjs'),
    import(/* @vite-ignore */ base + 'engine/fft.js'),
    import(/* @vite-ignore */ base + 'model.mjs?v=3'),
  ])
  ort.env.wasm.numThreads = 1
  ort.env.wasm.wasmPaths = base + 'engine/'
  const [runtime, swiftModel, estimator, basic] = await Promise.all([
    resources.loadRuntime(),
    resources.loadPitch('swift'),
    loadEstimator(base),
    resources.loadPitch('basic'),
  ])
  ort.env.wasm.wasmBinary = runtime
  const session = (model: ArrayBuffer) =>
    ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const swiftSession = await session(swiftModel)
  let x = resample(pcm)
  let direct: Measurements['direct'], swift: Float32Array
  try {
    swift = await fundamental(ort, swiftSession, x)
    if (side && centered(pcm, side, notes)) {
      const lead = focus(pcm, side, spectrum)
      x = resample(lead)
      direct = {
        energy: directEnergy(pcm, side, lead),
        swift: await fundamental(ort, swiftSession, x),
      }
    }
  } finally {
    await swiftSession.release()
  }
  const harmony = await session(basic)
  let polyphony: Uint8Array
  try {
    polyphony = await simultaneous(ort, harmony, pcm)
  } finally {
    await harmony.release()
  }
  const network = await session(estimator)
  try {
    const mel = spectrogram(x, spectrum)
    const { syllables, articulation } = await boundaries(ort, network, mel)
    return {
      swift,
      syllables,
      direct,
      polyphony,
      articulation,
      changes: vowelChanges(mel, syllables),
    }
  } finally {
    await network.release()
  }
}
