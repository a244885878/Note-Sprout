import type { Measurements } from '../analysis/frames'

export const sampleRate = 22050
export const tick = 10
export const lowestKey = 21
export const keys = 88
export type Frames = Required<Omit<Measurements, 'direct'>>
export type Source = 'vocal' | 'mix'
export type Channel<K extends Source = Source> = {
  kind: K
  rate: number
  /** 第一个样本相对原始解码的位置，单位为采样。 */
  origin: number
  frames: Frames
}
export type Recording = { [K in Source]: Channel<K> }

function valid(data: Frames, length: number) {
  const { pcm, world, swift, polyphony, syllables, changes, articulation } = data
  // 不能按四舍五入后的毫秒数推算末帧。SwiftF0 舍尾，WORLD 和 Basic Pitch 补尾，
  // 音素模型的居中窗口在整步长末端仍会返回一帧。
  const mel = 1 + Math.floor(length / 441)
  const resampled = Math.floor((length * 320) / 441)
  if (
    !(pcm instanceof Int16Array) ||
    pcm.length !== length ||
    !(world instanceof Int32Array) ||
    world.length !== Math.ceil((length * 200) / sampleRate) ||
    !(swift instanceof Float32Array) ||
    swift.length !== 2 * Math.floor(resampled / 256) ||
    !(polyphony instanceof Uint8Array) ||
    polyphony.length !== Math.ceil(length / 256) * keys * 2 ||
    !(syllables instanceof Float32Array) ||
    syllables.length !== 3 * mel ||
    !(articulation instanceof Uint8Array) ||
    articulation.length !== mel ||
    !(changes instanceof Uint8Array) ||
    changes.length !== mel
  )
    return false
  for (let i = 0; i < swift.length; i += 2) {
    const midi = swift[i]!,
      prob = swift[i + 1]!
    if (!(midi >= 0 && midi <= 108 && prob >= 0 && prob <= 1)) return false
  }
  return (
    world.every((v) => v >= 0 && v <= 10800) &&
    syllables.every((v) => v >= 0 && v <= 1) &&
    changes.every((v) => v <= 1) &&
    articulation.every((v) => v <= 2)
  )
}

export function checkRecording({ mix, vocal }: Recording, signal?: AbortSignal) {
  signal?.throwIfAborted()
  const length = vocal.frames.pcm.length
  if (
    mix.kind !== 'mix' ||
    vocal.kind !== 'vocal' ||
    length < sampleRate * 0.03 ||
    length > sampleRate * 360 ||
    [mix, vocal].some((s) => s.rate !== sampleRate || s.origin !== 0 || !valid(s.frames, length))
  )
    throw new Error('缺少完整且对齐的原声或分轨测量')
  const fields: (keyof Frames)[] = [
    'pcm',
    'world',
    'swift',
    'syllables',
    'changes',
    'articulation',
    'polyphony',
  ]
  for (const field of fields) {
    const a = mix.frames[field],
      b = vocal.frames[field]
    if (
      a.buffer === b.buffer &&
      a.byteOffset < b.byteOffset + b.byteLength &&
      b.byteOffset < a.byteOffset + a.byteLength
    )
      throw new Error('原声与分轨测量不可复用同一段数据')
  }
  return Math.ceil((length * 1000) / sampleRate)
}
