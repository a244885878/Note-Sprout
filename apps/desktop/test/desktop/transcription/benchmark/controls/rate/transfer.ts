import {
  checkRecording,
  keys,
  type Frames,
  type Recording,
} from '../../../../../../electron/renderer/transcription/engine/input.ts'
import { validate, type Note } from '../../alignment.ts'

// 2973 / 2500 对应放慢约三个半音。仅用于输入干预，不改变客户端解码器。
export const ratio = 2973 / 2500
const semitones = 12 * Math.log2(ratio)
const integerShift = Math.round(semitones)

function mapFrames(from: Frames, to: Frames, slowInput: boolean): Frames {
  // 目标时间 t 的测量来自源时钟的 t * scale。字段只和相同采样步长的自身配对。
  const scale = slowInput ? ratio : 1 / ratio
  const shift = slowInput ? semitones : -semitones
  const delta = slowInput ? integerShift : -integerShift
  const index = (i: number, n: number) => Math.min(n - 1, Math.round(i * scale))
  const world = new Int32Array(to.world.length)
  for (let i = 0; i < world.length; i++) {
    const q = from.world[index(i, from.world.length)]!
    const v = q + Math.round(shift * 100)
    if (q > 0 && v > 0 && v <= 10800) world[i] = v
  }
  const swift = new Float32Array(to.swift.length)
  for (let i = 0; i < swift.length; i += 2) {
    const j = index(i / 2, from.swift.length / 2) * 2
    const q = from.swift[j]!,
      v = q + shift
    // 没有基频的帧保持无基频。不能将越界的推断挤到最高或最低音。
    if (q > 0 && v > 0 && v <= 108) swift[i] = v
    swift[i + 1] = q > 0 && !swift[i] ? 0 : from.swift[j + 1]!
  }
  const changes = new Uint8Array(to.changes.length)
  const articulation = new Uint8Array(to.articulation.length)
  const syllables = new Float32Array(to.syllables.length)
  for (let i = 0; i < changes.length; i++) {
    const j = index(i, from.changes.length)
    changes[i] = from.changes[j]!
    articulation[i] = from.articulation[j]!
    for (let c = 0; c < 3; c++) syllables[3 * i + c] = from.syllables[3 * j + c]!
  }
  const polyphony = new Uint8Array(to.polyphony.length)
  const n = polyphony.length / (2 * keys),
    old = from.polyphony.length / (2 * keys)
  for (let i = 0; i < n; i++) {
    const j = index(i, old)
    for (let ch = 0; ch < 2; ch++) {
      const source = (j + ch * old) * keys
      const start = source + Math.max(0, -delta),
        end = source + keys - Math.max(0, delta)
      polyphony.set(from.polyphony.subarray(start, end), (i + ch * n) * keys + Math.max(0, delta))
    }
  }
  return { pcm: to.pcm, swift, world, changes, articulation, syllables, polyphony }
}

export function checkPair(original: Recording, slow: Recording) {
  const duration = checkRecording(original)
  checkRecording(slow)
  const count = original.vocal.frames.pcm.length
  if (Math.ceil((count * 2973) / 2500) !== slow.vocal.frames.pcm.length)
    throw new Error('变速前后的采样长度不符')
  return duration
}

// 只交换测量。真实波形和整个解码过程使用目标时钟。
export function exchange(original: Recording, slow: Recording, slowInput: boolean): Recording {
  checkPair(original, slow)
  const [from, to] = slowInput ? [slow, original] : [original, slow]
  return {
    mix: { ...to.mix, frames: mapFrames(from.mix.frames, to.mix.frames, slowInput) },
    vocal: { ...to.vocal, frames: mapFrames(from.vocal.frames, to.vocal.frames, slowInput) },
  }
}

export function restore(notes: readonly Note[], duration: number): Note[] {
  validate(notes)
  const at = (t: number) => Math.min(duration, Math.round(t / ratio))
  const original = notes.map(([a, b, k]): Note => [at(a), at(b), k + integerShift])
  validate(original)
  return original
}
