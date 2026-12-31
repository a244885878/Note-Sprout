import { analysisRate, type Onset } from '../pitch/pitch'
import { vowelBoundary } from '../vocal/vowel'

// 长音按字切开后，不能让所有字都沿用整段的音高。只更正半音内的偏差，
// 要求清晰的元音连续停稳，且跟踪结果和未平滑的模型输出都支持新键。
export function centerSyllables(
  notes: Onset[],
  bpm: number,
  pitch: Float32Array,
  levels: Float32Array,
  detected: Float32Array,
) {
  const step = 3000 / bpm
  const frame = (i: number) => 2 * Math.round((i * 10 + 5) / 16)
  function center(key: number, from: number, to: number) {
    const floor = Math.max(0.01, 0.34 * Math.max(...levels.subarray(from, to)))
    const counts = [0, 0, 0]
    const sustained = [false, false, false]
    let run = 0,
      prior = -1
    for (let i = from; i < to; i++) {
      const at = frame(i)
      const delta = Math.round(pitch[i]! - key)
      const match =
        levels[i]! >= floor &&
        detected[at + 1]! >= 0.56 &&
        Math.abs(pitch[i]! - key - delta) <= 0.43 &&
        Math.abs(detected[at]! - key - delta) <= 0.53
      if (!match || Math.abs(delta) > 1) {
        run = 0
        continue
      }
      const bin = delta + 1
      counts[bin]!++
      run = prior === bin ? run + 1 : 1
      if (run >= 8) sustained[bin] = true
      prior = bin
    }
    const best = counts.findIndex((n, i) => sustained[i] && n >= (to - from) * 0.52)
    if (best >= 0) return key + best - 1
  }
  return notes.flatMap((n, i) => {
    const start = Math.round(n.start * 100),
      end = Math.round(n.end * 100)
    const length = end - start
    const prev = notes[i - 1],
      next = notes[i + 1]
    if (length < 12 || length > Math.max(45, step * 2.3)) return [n]
    // 两个相邻半音也可能被合成一拍。只在拍中有明显收音或辅音时复查两边，
    // 避免把一字中的颤音拆开。
    if (length >= step * 1.7 && length <= step * 2.3 && length >= 30) {
      const mid = Math.round((start + end) / 2)
      let at = mid,
        confidence = 1
      for (let j = mid - 4; j <= mid + 4; j++) {
        confidence = Math.min(confidence, detected[frame(j) + 1] ?? 1)
        if (levels[j]! < levels[at]!) at = j
      }
      const shoulders = Math.min(
        Math.max(...levels.subarray(mid - 12, mid - 4)),
        Math.max(...levels.subarray(mid + 4, mid + 12)),
      )
      if (confidence < 0.48 && levels[at]! < shoulders * 0.7 && shoulders >= 0.025) {
        const split = Math.round((mid + at) / 2)
        const left = center(n.midi, start, split),
          right = center(n.midi, split, end)
        if (left !== undefined && right !== undefined && Math.abs(left - right) === 1) {
          return [
            { ...n, midi: left, end: split / 100 },
            { ...n, midi: right, start: split / 100 },
          ]
        }
      }
    }
    if (
      (prev?.midi === n.midi && n.start - prev.end < 0.08) ||
      (next?.midi === n.midi && next.start - n.end < 0.08)
    ) {
      const midi = center(n.midi, start, end)
      if (midi !== undefined && midi !== n.midi) return [{ ...n, midi }]
    }
    return [n]
  })
}

// 前一个字滑到下一音，随后是较长的擦音。短促的滑尾和擦音后的元音
// 可能各占一键，反而漏掉后面的轻读字。只有在下一拍有独立收音时重排两键。
function fricative(
  left: Onset,
  a: Onset,
  b: Onset,
  bpm: number,
  pcm: Float32Array,
  levels: Float32Array,
) {
  const step = Math.round(3000 / bpm)
  const frame = analysisRate / 100
  const start = Math.round(a.start * 100),
    second = Math.round(b.start * 100)
  const end = Math.round(b.end * 100)
  if (
    left.midi === a.midi ||
    a.start - left.end > 0.03 ||
    second - start > step * 1.35 ||
    end - second < step * 1.5 ||
    second - start < 14
  )
    return
  const peak = Math.max(...levels.subarray(start, second))
  let noisy = 0
  for (let i = start; i < second; i++) {
    if (levels[i]! > peak * 0.35 || levels[i]! < 0.005) continue
    let slope = 0
    for (let j = i * frame + 1; j < (i + 1) * frame; j++) slope += (pcm[j]! - pcm[j - 1]!) ** 2
    if (slope > frame * levels[i]! ** 2 * 1.25) noisy++
  }
  if (noisy < 9 || noisy < (second - start) * 0.5) return
  let split = second + step
  for (let i = split - 5; i <= second + step + 5 && i < end - 8; i++)
    if (levels[i]! < levels[split]!) split = i
  const shoulder = Math.min(
    Math.max(...levels.subarray(split - 8, split - 2)),
    Math.max(...levels.subarray(split + 2, split + 8)),
  )
  if (
    shoulder < 0.03 ||
    levels[split]! > shoulder * 0.68 ||
    split - second < 11 ||
    end - split < 10
  )
    return
  left.end = (second - noisy) / 100
  a.start = (second - Math.round(noisy * 0.6)) / 100
  a.end = b.start = split / 100
}

// 先比较一秒内的响度起伏，再核对字头两侧各 120 ms 的波形。
// 只采信录音里确实复用的唱句，不把另一遍的改唱和临场装饰移植过来。
function sameRecording(pcm: Float32Array, levels: Float32Array, first: number, second: number) {
  const a = Math.round(first * 100),
    b = Math.round(second * 100)
  if (Math.min(a, b) < 50 || Math.max(a, b) + 50 > levels.length) return false
  let x = 0,
    y = 0,
    xx = 0,
    yy = 0,
    xy = 0
  for (let i = -50; i < 50; i++) {
    const l = levels[a + i]!,
      r = levels[b + i]!
    x += l
    y += r
    xx += l * l
    yy += r * r
    xy += l * r
  }
  const norm = Math.sqrt(Math.max(0, (xx - (x * x) / 100) * (yy - (y * y) / 100)))
  if (!norm || xy - (x * y) / 100 < 0.7 * norm) return false
  const from = Math.round(first * analysisRate),
    to = Math.round(second * analysisRate)
  const radius = Math.round(0.12 * analysisRate)
  for (let jitter = -3; jitter <= 3; jitter++) {
    let left = 0,
      right = 0,
      both = 0
    for (let i = -radius; i < radius; i++) {
      const u = pcm[from + i]!,
        v = pcm[to + i + jitter]!
      left += u * u
      right += v * v
      both += u * v
    }
    if (both > 0.9 * Math.sqrt(left * right)) return true
  }
  return false
}

// 同键上的咬字和拖腔都可能出现音色变化。先收回连续元音尾部的误击，
// 再用其他段落已知的起音复核缺字。切分只影响同一个键，不改变音高与句长。
export function repeatedKeys(
  input: Onset[],
  bpm: number,
  pcm: Float32Array,
  levels: Float32Array,
  pitch: Float32Array,
) {
  const bar = 240 / bpm
  const attacks = new Map<number, number[]>()
  const notes: Onset[] = []
  for (let i = 2; i < input.length; i++) {
    const a = input[i - 1]!,
      b = input[i]!
    if (a.midi === b.midi && b.start - a.end < 0.055)
      fricative(input[i - 2]!, a, b, bpm, pcm, levels)
  }
  for (const [i, n] of input.entries()) {
    const prev = notes.at(-1)
    if (
      prev &&
      prev.midi === n.midi &&
      n.start - prev.end < 0.08 &&
      n.end - n.start >= 0.12 &&
      n.start >= 0.1
    ) {
      const t = Math.round(n.start * 100)
      const before = Math.max(...levels.subarray(t - 10, t - 4))
      const after = Math.max(...levels.subarray(t + 4, t + 12))
      const low = Math.min(...levels.subarray(t - 4, t + 5))
      const stable = pitch.subarray(t - 9, t + 12).every((p) => Math.abs(p - n.midi) < 0.55)
      const fading = (input[i + 1]?.start ?? Infinity) - n.end > 0.2 && after < before * 0.55
      if (
        stable &&
        (fading || n.end - n.start > 0.32) &&
        low > Math.min(before, after) * 0.85 &&
        (vowelBoundary(pcm, n.midi, t)?.change ?? 1) < 0.32
      ) {
        prev.end = n.end
        continue
      }
      const list = attacks.get(n.midi) ?? []
      list.push(n.start)
      attacks.set(n.midi, list)
    }
    notes.push(n)
  }
  return notes.flatMap((n) => {
    if (n.end - n.start < 0.3) return [n]
    for (const at of attacks.get(n.midi) ?? []) {
      const bars = Math.round((n.start - at) / bar)
      if (Math.abs(bars) < 2) continue
      const when = at + bars * bar
      if (when < n.start + 0.14 || when > n.end - 0.12) continue
      const t = Math.round(when * 100)
      const left = Math.max(...levels.subarray(t - 12, t - 4))
      const right = Math.max(...levels.subarray(t + 5, t + 13))
      if (
        Math.min(left, right) < 0.012 ||
        Math.min(...levels.subarray(t - 4, t + 5)) > Math.min(left, right) * 0.85
      )
        continue
      // 擦音可能占去 100 ms 以上。查找两侧元音时不越过本键的边界。
      const vowel = (from: number, to: number) =>
        pitch.subarray(from, to).filter((p) => Math.abs(p - n.midi) < 1.35).length >= 4
      if (
        !vowel(Math.max(t - 18, Math.round(n.start * 100)), t) ||
        !vowel(t, Math.min(t + 18, Math.round(n.end * 100))) ||
        !sameRecording(pcm, levels, at, when)
      )
        continue
      return [
        { ...n, end: t / 100 },
        { ...n, start: t / 100 },
      ]
    }
    return [n]
  })
}
