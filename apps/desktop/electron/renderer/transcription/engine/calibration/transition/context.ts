import type { Boundary } from '../../evidence/boundary.ts'
import { keys, lowestKey, tick, type Frames } from '../../input.ts'

// 与逐帧时序模型使用相同的左右观测窗。旧基频两路，额外的自相关和互相关各一路。
const bands = [
  [-12, -4],
  [-4, 0],
  [0, 4],
  [4, 12],
] as const
// 让四路测量都能看见紧贴换键点的左右各一帧，先对称平均再参与拟合。
const centered = [...bands, [-1, 1] as const]
const sources = 4
const shared = 7
export const pairWidth = 2 * sources * bands.length
export const width = shared + pairWidth
export const timingWidth = shared + 2 * sources * centered.length

export function validateNative(data: Float32Array, length: number) {
  if (!(data instanceof Float32Array) || data.length !== 4 * length)
    throw new Error('基频复测与原音频未对齐')
  for (let i = 0; i < data.length; i += 2) {
    const midi = data[i]!,
      strength = data[i + 1]!
    if (!(midi >= 0 && midi <= 108 && strength >= 0 && strength <= 1) || (!midi && strength))
      throw new Error('基频复测的音高或强度无效')
  }
}

function support(midi: number, strength: number, key: number) {
  return Math.fround(Math.max(0, 1 - Math.abs(midi - key)) * strength)
}

/** 同一时刻各路径共享前后窗。只按需测当前竞争键，可以乱序回放。 */
export function pairContext(f: Frames, native: Float32Array, length: number, timing = false) {
  validateNative(native, length)
  const windows = timing ? centered : bands
  const perKey = sources * windows.length
  const measured = new Float32Array(perKey * keys)
  const seen = new Int32Array(keys).fill(-1)
  const sum = new Float64Array(sources)
  function capture(at: number, key: number) {
    const k = key - lowestKey
    const start = k * perKey
    if (seen[k] !== at) {
      for (let band = 0; band < windows.length; band++) {
        const [left, right] = windows[band]!
        sum.fill(0)
        for (let d = left; d < right; d++) {
          const i = Math.max(0, Math.min(length - 1, at + d))
          const ms = (i + 0.5) * tick
          const s = 2 * Math.min(f.swift.length / 2 - 1, Math.round(ms / 16))
          const w = Math.min(f.world.length - 1, Math.round(ms / 5))
          sum[0] = sum[0]! + support(f.swift[s]!, f.swift[s + 1]!, key)
          sum[1] = sum[1]! + support(Math.fround(f.world[w]! / 100), 1, key)
          sum[2] = sum[2]! + support(native[4 * i]!, native[4 * i + 1]!, key)
          sum[3] = sum[3]! + support(native[4 * i + 2]!, native[4 * i + 3]!, key)
        }
        for (let j = 0; j < sources; j++)
          measured[start + band * sources + j] = sum[j]! / (right - left)
      }
      seen[k] = at
    }
    return start
  }

  return (at: number, from: number, to: number, row: Float32Array, offset: number) => {
    const u = capture(at, from),
      v = capture(at, to)
    for (let j = 0; j < perKey; j++) {
      row[offset + j] = measured[u + j]!
      row[offset + perKey + j] = measured[v + j]!
    }
  }
}

export function context(f: Frames, native: Float32Array, length: number, timing = false) {
  const pair = pairContext(f, native, length, timing)
  const row = new Float32Array(timing ? timingWidth : width)
  // 本帧的起音选项共享旧音，模型只能看相对距离和对候选的支持，不含曲名和绝对时码。
  return (at: number, from: number, to: number, edge: Boundary) => {
    const i = 3 * Math.min(f.syllables.length / 3 - 1, Math.round(((at + 0.5) * tick) / 20))
    row[0] = edge.repeat
    row[1] = edge.onset
    row[2] = Number(edge.detached)
    row[3] = f.syllables[i]!
    row[4] = f.syllables[i + 1]!
    row[5] = f.syllables[i + 2]!
    row[6] = Math.log1p(Math.abs(to - from))
    pair(at, from, to, row, shared)
    return row
  }
}
