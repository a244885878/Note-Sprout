import { keyEvidence } from './keyEvidence'
import { analysisRate, type Onset } from './pitch'

// 同一次录音叠上另一声部，响度和基频都可能变了。比较原波形和
// 一阶差分，要求字头、音身在同一个采样偏移上都能对齐。
function matches(pcm: Float32Array, n: Onset, shift: number, minimum: number, fading = false) {
  const a = Math.round(n.start * analysisRate)
  const b = Math.round(n.end * analysisRate)
  if (a < 1 || a + shift < 1 || b > pcm.length || b + shift > pcm.length) return false
  let x = 0,
    y = 0,
    xy = 0,
    dx = 0,
    dy = 0,
    dxy = 0
  for (let i = a; i < b; i++) {
    const u = pcm[i]!,
      v = pcm[i + shift]!
    const du = u - pcm[i - 1]!,
      dv = v - pcm[i + shift - 1]!
    x += u * u
    y += v * v
    xy += u * v
    dx += du * du
    dy += dv * dv
    dxy += du * dv
  }
  if (fading && x >= 0.81 * y) return false
  return xy > minimum * Math.sqrt(x * y) && dxy > (minimum - 0.16) * Math.sqrt(dx * dy)
}

// 只用另一遍确认字头。前后音的切点和键位仍取自本次演唱。
export function repeatedAttack(pcm: Float32Array, note: Onset, other: Onset, step: number) {
  const bar = 8 * step
  const bars = Math.round((other.start - note.start) / bar)
  const shift = bars * bar
  if (
    Math.abs(bars) < 2 ||
    note.midi !== other.midi ||
    Math.abs(other.start - note.start - shift) > 0.04 ||
    Math.abs(other.end - note.end - shift) > 0.04
  )
    return false
  const offset = Math.round(shift * analysisRate)
  for (let i = offset - 3; i <= offset + 3; i++) {
    if (matches(pcm, note, i, 0.65)) return true
  }
  return false
}

// 只撤回本次录音没有独立音高的短键，不从其他段落增补旋律。
// 在原始列表上找参照，避免一次合并成为下一次合并的依据。
export function joinRepeatedTakes(
  input: Onset[],
  step: number,
  pcm: Float32Array,
  model: Uint8Array,
  raw: (tick: number) => number,
  confidence: (tick: number) => number,
) {
  const bar = 8 * step
  const byKey = new Map<number, Onset[]>()
  for (const n of input) {
    const list = byKey.get(n.midi) ?? []
    list.push(n)
    byKey.set(n.midi, list)
  }
  function reference(left: Onset, right: Onset, layered: boolean) {
    const candidates: number[] = []
    for (const other of byKey.get(right.midi) ?? []) {
      const delta = other.start - left.start
      const bars = Math.round(delta / bar)
      const shift = bars * bar
      if (bars > 128) break
      if (
        bars < -128 ||
        Math.abs(bars) < 2 ||
        Math.abs(delta - shift) > Math.min(0.07, step * 0.34) ||
        Math.abs(other.end - shift - right.end) > Math.min(0.09, step * 0.45)
      )
        continue
      const offset = Math.round(shift * analysisRate)
      const cutoff = layered ? 0.72 : 0.86
      for (let j = offset - 3; j <= offset + 3; j++) {
        if (!matches(pcm, left, j, cutoff) || !matches(pcm, right, j, cutoff)) continue
        candidates.push(other.start - shift)
        break
      }
    }
    if (!candidates.length) return
    return candidates.sort((a, b) => a - b)[candidates.length >> 1]
  }
  function weak(n: Onset) {
    if (n.end - n.start > Math.min(0.2, step)) return
    let voiced = 0
    for (let j = Math.round(n.start * 100); j < Math.round(n.end * 100); j++) {
      if (confidence(j) > 0.56 && Math.abs(raw(j) - n.midi) <= 0.53 && ++voiced >= 5) return
    }
    return keyEvidence(model, n.midi, n.start, n.end)
  }
  // 录音中的节拍延迟会让句尾最后两个音又响一遍。两个键都必须和
  // 一拍前的波形及其差分对齐、逐个衰减，且没有独立起音，才认作回声。
  function delayedPair(i: number, left: Onset, right: Onset) {
    const before = input[i - 2]
    const previous = input[i - 1]
    const beat = 2 * step
    if (
      !before ||
      !previous ||
      left.midi === right.midi ||
      before.midi !== left.midi ||
      previous.midi !== right.midi ||
      Math.abs(left.start - before.start - beat) > step * 0.35 ||
      Math.abs(right.start - previous.start - beat) > step * 0.35 ||
      Math.abs(right.end - left.start - beat) > step * 0.4 ||
      (input[i + 2]?.start ?? Infinity) - right.end < beat
    )
      return false
    const shift = -Math.round(beat * analysisRate)
    return [left, right].every((note) => {
      const key = keyEvidence(model, note.midi, note.start, note.end)
      return key && key.onset < 0.3 && key.mean < 0.26 && matches(pcm, note, shift, 0.52, true)
    })
  }
  const output: Onset[] = []
  for (let i = 0; i < input.length; i++) {
    const left = input[i]!,
      right = input[i + 1]
    if (!right || right.start - left.end > 0.025) {
      output.push(left)
      continue
    }
    if (delayedPair(i, left, right)) {
      i++
      continue
    }
    const first = weak(left)
    const same = left.midi === right.midi
    const last = same && weak(right)
    // 连续同键优先保留真正开口的那一下，尾音衰减或辅音不能再触键。
    if (
      last &&
      last.onset < 0.32 &&
      last.mean < 0.32 &&
      reference(left, right, false) !== undefined
    ) {
      output.push({ ...left, end: right.end })
      i++
      continue
    }
    if (!first || first.peak > 0.45) {
      output.push(left)
      continue
    }
    const attack = keyEvidence(
      model,
      right.midi,
      right.start,
      Math.min(right.end, right.start + step),
    )
    const upper = right.midi > left.midi + 2 && keyEvidence(model, right.midi, left.start, left.end)
    const layered = !!upper && upper.floor > 0.4 && upper.mean > Math.max(0.48, first.mean + 0.13)
    const glide = !same && Math.abs(left.midi - right.midi) <= 2 && first.peak < 0.3
    const consonant = same && first.onset < 0.35 && first.mean < 0.3
    if (attack && attack.peak >= 0.46 && (layered || glide || consonant)) {
      const at = reference(left, right, layered)
      if (at !== undefined) {
        const prev = output.at(-1)
        // 叠唱时才允许缩短前一个键，且只能移到主唱确实出现的地方。
        let start = left.start
        if (layered && prev && at < start && at - prev.start >= 0.1) {
          const early = Math.round(at * 100) / 100
          const entry = keyEvidence(model, right.midi, early, start)
          if (entry && entry.mean >= 0.38) {
            start = early
            if (prev.end > start) output[output.length - 1] = { ...prev, end: start }
          }
        }
        if (consonant) start = Math.max(left.start, right.start - 0.04)
        output.push({ ...right, start })
        i++
        continue
      }
    }
    output.push(left)
  }
  return output
}
