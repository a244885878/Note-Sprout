import { keys, lowestKey, type Frames } from '../../input.ts'
import { spread, type Lane } from '../../evidence/channel.ts'
import { pairContext, pairWidth } from '../transition/context.ts'

const shared = 5
export const width = shared + pairWidth

function strongest(row: Float32Array) {
  let k = -1,
    peak = 0
  for (let j = 0; j < row.length; j++) {
    if (row[j]! > peak) {
      peak = row[j]!
      k = j
    }
  }
  return k
}

// 两种本机读数共享相同的扩散核。未测到时保留空观测，不能把无声当成最低键。
export function nativeFrame(native: Float32Array, i: number, row: Float32Array) {
  row.fill(0)
  const j = i * 4
  const ac = native[j + 1]!,
    cc = native[j + 3]!
  const scale = ac + cc
  if (!scale) return
  spread(row, native[j]!, ac / scale)
  spread(row, native[j + 2]!, cc / scale)
}

// 只在两个来源都提出键、首选键却不同的地方比较证据。返回的行在下次读取时复用。
export function disagreements(frames: Frames, vocal: Lane, native: Float32Array) {
  const size = vocal.points.length
  const pair = pairContext(frames, native, size)
  const row = new Float32Array(width)
  const second = new Float32Array(keys)
  return (i: number) => {
    const original = vocal.points[i]!.pitch
    nativeFrame(native, i, second)
    const a = strongest(original),
      b = strongest(second)
    if (a < 0 || b < 0 || a === b) return
    row[0] = Math.abs(a - b)
    row[1] = original[a]!
    row[2] = original[b]!
    row[3] = second[a]!
    row[4] = second[b]!
    const first = a + lowestKey,
      alternative = b + lowestKey
    pair(i, first, alternative, row, shared)
    return { first, alternative, row }
  }
}
