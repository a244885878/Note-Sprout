// 同音换字不一定有音量低谷。把相邻梅尔频带的功率合并，去掉整体
// 电平后比较两个元音的谱包络。只把超过两边自然起伏的变化作为旁证。
export function vowelChanges(mel: Float32Array, syllables: Float32Array) {
  const frames = mel.length / 80
  const width = 13
  const shape = new Float32Array(frames * width)
  for (let i = 0; i < frames; i++) {
    const offset = i * width
    let high = -Infinity
    for (let band = 0; band < width; band++) {
      const start = i * 80 + 10 + band * 5
      let power = 0
      for (let j = start; j < start + 5; j++) power += 10 ** (mel[j]! / 10)
      const db = 10 * Math.log10(power / 5 + 1e-12)
      shape[offset + band] = db
      high = Math.max(high, db)
    }
    let sum = 0
    for (let j = offset; j < offset + width; ++j) {
      shape[j] = Math.max(shape[j]!, high - 52)
      sum += shape[j]!
    }
    for (let j = offset; j < offset + width; ++j) shape[j]! -= sum / width
  }
  const distance = (a: Float32Array, b: Float32Array) => {
    let d = 0
    for (let k = 0; k < width; k++) d += (a[k]! - b[k]!) ** 2
    return Math.sqrt(d / width)
  }
  const at = (i: number) => shape.subarray(i * width, (i + 1) * width)
  function vowel(start: number) {
    const avg = new Float32Array(width)
    for (let i = start; i < start + 5; i++)
      for (let k = 0; k < width; k++) avg[k]! += shape[i * width + k]! / 5
    let dev = 0
    for (let i = start; i < start + 5; i++) dev += distance(avg, at(i))
    return { avg, dev: dev / 5 }
  }
  const out = new Uint8Array(frames)
  for (let i = 7; i + 7 <= frames; ++i) {
    if (syllables[i * 3]! < 0.36) continue
    const left = vowel(i - 7),
      right = vowel(i + 2)
    const noise = (left.dev + right.dev) / 2
    const shift = distance(left.avg, right.avg)
    let consonant = 0
    for (let j = i - 3; j <= i + 3; j++) {
      const frame = at(j)
      consonant = Math.max(
        consonant,
        Math.min(distance(frame, left.avg), distance(frame, right.avg)),
      )
    }
    if (shift > Math.max(5, noise * 2.45) || consonant > Math.max(6.5, noise * 2.75)) out[i] = 1
  }
  return out
}
