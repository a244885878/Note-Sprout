import { keyEvidence } from '../pitch/keyEvidence'
import { analysisRate, type Onset } from '../pitch/pitch'
import { peak } from './unison'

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

// 叠唱交接时，低声部可能让连续几个字被记成同一个键。只复核
// 已有短音。先在本次录音找出稳定的上方谱峰，再核对低声部和起音。
function layeredRepeat(
  notes: Onset[],
  index: number,
  step: number,
  pcm: Float32Array,
  model: Uint8Array,
  raw: (tick: number) => number,
  confidence: (tick: number) => number,
  pitch?: Float32Array,
) {
  const note = notes[index]!,
    next = notes[index + 1],
    prev = notes[index - 1]
  const key = note.midi
  const length = note.end - note.start
  if (
    !next ||
    next.start - note.end > 0.04 ||
    key < 39 ||
    key > 83 ||
    length < 0.14 ||
    length > Math.min(0.35, step * 1.6)
  )
    return note
  const pickup =
    prev?.midi === key &&
    note.start - prev.end < 0.04 &&
    next.midi - key >= 5 &&
    next.midi - key <= 9
  if (!pickup && key !== next.midi) return note
  const current = keyEvidence(model, key, note.start, note.end)
  if (!current || current.mean > 0.2) return note
  const a = Math.round(note.start * 100),
    b = Math.round(note.end * 100)
  let low = 0,
    original = 0
  for (let i = a; i < b; i++) {
    if (confidence(i) < 0.37) continue
    if (Math.abs(raw(i) - key + 12) < 2) low++
    if (Math.abs(raw(i) - key) < 0.55) original++
  }
  if (low < 2 || original > (b - a) * 0.25) return note
  const peaks = Array.from({ length: b - a }, (_, j) => peak(pcm, a + j, key - 3, key + 3, 0.12))
  const measured = peaks.filter(Boolean).sort((x, y) => x - y)
  if (measured.length < (b - a) * 0.6) return note
  const target = Math.round(measured[measured.length >> 1]!)
  if (
    target === key ||
    Math.abs(target - key) > 2 ||
    peaks.filter((p) => Math.abs(p - target) < 0.62).length < 0.55 * (b - a)
  )
    return note
  const lead = keyEvidence(model, target, note.start, note.end)
  if (!lead) return note
  let voiced = 0,
    doubled = 0
  for (let i = a; i < b; i++) {
    if (confidence(i) <= 0.37) continue
    if (Math.abs(raw(i) - target) < 0.55) voiced++
    if (Math.abs(raw(i) - target + 12) < 0.55) doubled++
  }
  // 八度叠唱时，单音高可能整段落在下声部。只有两层的字头都更强，
  // 且上方实测音正好在前后两键之间，才把重复键还原成经过音。
  if (
    !pickup &&
    prev &&
    note.start - prev.end < 0.04 &&
    Math.abs(target - key) === 1 &&
    target * 2 === prev.midi + key &&
    !original &&
    !voiced &&
    doubled >= Math.max(5, (b - a) * 0.35) &&
    lead.mean > current.mean &&
    lead.onset >= Math.max(0.6, current.onset + 0.12)
  ) {
    const lower = keyEvidence(model, target - 12, note.start, note.end)
    const other = keyEvidence(model, key - 12, note.start, note.end)
    if (
      !lower ||
      !other ||
      lower.mean < Math.max(0.3, other.mean + 0.06) ||
      lower.onset < Math.max(0.6, other.onset + 0.1)
    )
      return note
  } else if (lead.mean < current.mean + 0.05) return note
  else if (!pickup) {
    if (voiced < Math.max(6, 2 * original) || lead.peak < 0.4 || lead.mean < 0.23) return note
  } else {
    // 大跳前两人同时发声时，短音单独几帧不足以作决定。
    // 要求短音与之后的长音能在同一个采样偏移对齐另一遍录音。
    if (target < key || voiced < 3 || lead.onset < 0.48 || next.end - next.start < step * 1.5)
      return note
    const bar = step * 8
    const confirmed = notes.some((other, j) => {
      const following = notes[j + 1]
      if (other.midi !== target || following?.midi !== next.midi) return false
      const bars = Math.round((other.start - note.start) / bar)
      const shift = bars * bar
      if (
        Math.abs(bars) < 2 ||
        Math.abs(other.start - note.start - shift) > 0.065 ||
        Math.abs(following.start - next.start - shift) > 0.05
      )
        return false
      const offset = Math.round(shift * analysisRate)
      for (let i = offset - 3; i <= offset + 3; i++) {
        if (matches(pcm, next, i, 0.72) && matches(pcm, note, i, 0.32)) return true
      }
      return false
    })
    if (!confirmed) return note
  }
  // 同步弓弦与管乐用的连续曲线。保留原来唱准的帧，冲突处仅采用
  // 当前录音的实测上声部，缺乏依据时不追着低声部弯音。
  if (pitch) {
    for (let i = a; i < b; i++) {
      if (Math.abs(pitch[i]! - target) < 0.7) continue
      const value = peaks[i - a]!
      pitch[i] = Math.abs(value - target) < 1.1 ? value : 0
    }
  }
  return { ...note, midi: target }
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
  pitch?: Float32Array,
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
  return output.map((_, i) => layeredRepeat(output, i, step, pcm, model, raw, confidence, pitch))
}
