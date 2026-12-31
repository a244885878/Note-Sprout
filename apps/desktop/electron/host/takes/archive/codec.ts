import type { TrackBlock } from '../model'

// 原样保存 Float32。电子琴等双声道完全相同的片段只写一次，整段静音只记录帧数。
export function encode(input: Float32Array) {
  let lead = 0,
    band = 0
  if (input.length % 4) throw Error('分轨数据不完整')
  for (let i = 0; i < input.length; i += 4) {
    const a = input[i]!,
      b = input[i + 1]!,
      c = input[i + 2]!,
      d = input[i + 3]!
    if (!Number.isFinite(a + b + c + d)) throw Error('分轨信号无效')
    if (a !== b) lead = 2
    else if (!lead && a) lead = 1
    if (c !== d) band = 2
    else if (!band && c) band = 1
  }
  if (lead + band === 4) return { lead, band, packed: input }
  const packed = new Float32Array((input.length / 4) * (lead + band))
  if (packed.length) {
    let at = 0
    for (let i = 0; i < input.length; i += 4) {
      if (lead) packed[at++] = input[i]!
      if (lead === 2) packed[at++] = input[i + 1]!
      if (band) packed[at++] = input[i + 2]!
      if (band === 2) packed[at++] = input[i + 3]!
    }
  }
  return { lead, band, packed }
}

export function decode(packed: Float32Array, a: number, b: number, out: TrackBlock, start: number) {
  const stride = a + b
  if (!stride) return
  let j = 2 * start
  for (let i = 0; i < packed.length; i += stride, j += 2) {
    if (a) {
      out.lead[j] = packed[i]!
      out.lead[j + 1] = packed[i + a - 1]!
    }
    if (b) {
      out.band[j] = packed[i + a]!
      out.band[j + 1] = packed[i + stride - 1]!
    }
  }
}
