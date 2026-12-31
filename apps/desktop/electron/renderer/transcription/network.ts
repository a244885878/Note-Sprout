import type { Phrasing } from '../../../src/library/phrasing'
import { centered, directEnergy, focus, type Spectrum } from './focus'
import { resample, spectrogram } from './features'
import { vowelChanges } from './vowels'
import type { Measurements } from './frames'

type Runtime = typeof import('onnxruntime-web')
type Session = import('onnxruntime-web').InferenceSession
type Resources = {
  loadRuntime: () => Promise<ArrayBuffer>
  loadPitch: (name: 'swift') => Promise<ArrayBuffer>
}

export type Job = { base: string; pcm: Int16Array; side: Int16Array; notes: Phrasing }
export type Evidence = Pick<Measurements, 'swift' | 'direct' | 'syllables' | 'changes'>

async function loadEstimator(base: string) {
  const response = await fetch(base + 'electron/models/syllables.onnx')
  if (!response.ok) throw new Error('人声模型未安装')
  const data = await response.arrayBuffer()
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data))
  const id = Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('')
  if (id !== 'b963792f7a3f628a0abe6726e07a571abdc585c3344bb7dfaecb17b489f9d1ad')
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
      fmax: scalar(860),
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

// 每 15 秒一段，前后各听一秒。输出只给起声、收声与持续发声概率，
// 不含音名和歌词。整轨成功后才交给主唱复核。
export async function boundaries(ort: Runtime, session: Session, features: Float32Array) {
  const frames = features.length / 80
  const out = new Float32Array(frames * 3)
  for (let i = 0; i < frames; i += 750) {
    const l = Math.max(0, i - 50),
      r = Math.min(frames, i + 800)
    const x = features.subarray(l * 80, r * 80)
    const { evidence } = await session.run({ mel: new ort.Tensor('float32', x, [1, r - l, 80]) })
    if (!(evidence?.data instanceof Float32Array) || evidence.data.length !== 3 * (r - l))
      throw new Error('音符边界未完成')
    out.set(evidence.data.subarray((i - l) * 3, (Math.min(i + 750, r) - l) * 3), i * 3)
  }
  return out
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
  const [runtime, swiftModel, estimator] = await Promise.all([
    resources.loadRuntime(),
    resources.loadPitch('swift'),
    loadEstimator(base),
  ])
  ort.env.wasm.wasmBinary = runtime
  const session = (model: ArrayBuffer) =>
    ort.InferenceSession.create(model, { executionProviders: ['wasm'] })
  const swiftSession = await session(swiftModel)
  let x = resample(pcm)
  let direct: Measurements['direct'], swift: Float32Array
  try {
    swift = await fundamental(ort, swiftSession, x)
    if (centered(pcm, side, notes)) {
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
  const network = await session(estimator)
  try {
    const mel = spectrogram(x, spectrum)
    const syllables = await boundaries(ort, network, mel)
    return { swift, syllables, direct, changes: vowelChanges(mel, syllables) }
  } finally {
    await network.release()
  }
}
