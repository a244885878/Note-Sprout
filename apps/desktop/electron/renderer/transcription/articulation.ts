export const classes = 39
export const heldVowel = 1
export const newSyllable = 2

// 只比较同一段人声前后的发音变化。音素概率不出工作线程，不解码文字。
// 采用平方 Hellinger 距离，只衡量两个概率分布的差异。
export function articulationHints(phones: Float32Array) {
  const frames = phones.length / classes
  if (!frames || !Number.isInteger(frames) || !phones.every((v) => v >= 0 && v <= 1))
    throw new Error('发音测量不完整')
  const out = new Uint8Array(frames)
  const at = (i: number) => phones.subarray(i * classes, (i + 1) * classes)
  const before = new Float32Array(classes)
  const after = new Float32Array(classes)
  function mean(start: number, result: Float32Array) {
    result.fill(0)
    for (let i = start; i < start + 5; ++i) {
      const row = at(i)
      for (let k = 0; k < classes; k++) result[k]! += row[k]! / 5
    }
  }
  function distance(x: Float32Array, y: Float32Array) {
    let overlap = 0
    for (let k = 0; k < classes; ++k) overlap += Math.sqrt(x[k]! * y[k]!)
    return Math.max(0, 1 - overlap)
  }
  for (let i = 0; i < frames; ++i) {
    let total = 0
    for (const p of at(i)) total += p
    if (Math.abs(total - 1) > 0.001) throw new Error('发音测量不完整')
  }
  // 每侧取 100 ms 的均值作参照，保留中间短辅音。缓慢变化或证据
  // 不明确时返回 0，继续使用原有的频谱、起声、收声和基频复核。
  for (let i = 7; i + 7 <= frames; ++i) {
    mean(i - 7, before)
    mean(i + 2, after)
    let span = 0,
      peak = 0
    for (let j = i - 3; j <= i + 3; ++j) {
      const row = at(j)
      span = Math.max(span, distance(row, before), distance(row, after))
      peak = Math.max(peak, distance(row, at(j - 1)))
    }
    if (span < 0.35 && peak <= 0.18 && distance(before, after) < 0.3) out[i] = heldVowel
    if (span > 2 / 3 && peak > 0.25) out[i] = newSyllable
  }
  return out
}
