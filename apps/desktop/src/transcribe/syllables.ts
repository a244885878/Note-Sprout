import { tonalPrior } from './harmony'
import type { Onset } from './pitch'

const frame = (t: number) => Math.round(t * 100)

// 对比字头两侧各 40 ms 的短时自相关。用能量归一化后，单纯的渐强、
// 渐弱不会被当成韵母改变。只在候选拍点计算，避免整曲逐帧做频谱分析。
function vowelChange(pcm: Float32Array, i: number) {
  const center = i * 80 + 40
  function spectrum(from: number) {
    const ac = new Float64Array(9)
    for (let j = from; j < from + 312; j++) {
      const x = pcm[j]!
      for (let k = 0; k < ac.length; k++) ac[k]! += x * pcm[j + k]!
    }
    return ac.map((x) => x / Math.max(1e-8, ac[0]!))
  }
  const a = spectrum(center - 480),
    b = spectrum(center + 160)
  return Math.sqrt(a.reduce((sum, x, j) => sum + (x - b[j]!) ** 2, 0) / a.length)
}

// 用歌手自己的一串字头估计细分拍的位置。鼓点与咬字常有固定的先后，
// 不把起拍强行放在文件开头。自由节奏、三连音等没有足够证据时不校正。
function phrasingPulse(notes: Onset[], bpm: number) {
  if (!Number.isFinite(bpm) || bpm < 30 || bpm > 300) return
  const step = 30 / bpm
  const angle = (2 * Math.PI) / step
  let x = 0,
    y = 0,
    count = 0
  for (const n of notes) {
    if (n.end - n.start < 0.11) continue
    x += Math.cos(n.start * angle)
    y += Math.sin(n.start * angle)
    count++
  }
  if (count < 12 || Math.hypot(x, y) < 0.29 * count) return
  const origin = Math.atan2(y, x) / angle
  return (t: number) => origin + Math.round((t - origin) / step) * step - t
}

export function syllables(
  input: Onset[],
  pitch: Float32Array,
  levels: Float32Array,
  detected: Float32Array,
  bpm: number,
  pcm: Float32Array,
) {
  const pulse = phrasingPulse(input, bpm)
  const tonal = tonalPrior(input)
  const weightByClass = new Float32Array(12)
  for (const n of input) weightByClass[n.midi % 12]! += Math.min(n.end - n.start, 0.5)
  const bin = (i: number) => 2 * Math.round((i * 10 + 5) / 16)
  const confidence = (i: number) => detected[bin(i) + 1] ?? 0
  const result: Onset[] = []
  const limit = Math.min(11, Math.round(1500 / bpm))
  for (const [index, n] of input.entries()) {
    const start = frame(n.start),
      end = frame(n.end)
    const previous = result.at(-1)
    const next = input[index + 1]
    const left = previous && start - frame(previous.end) <= 3 ? previous : undefined
    const right = next && frame(next.start) - end <= 3 ? next : undefined
    const length = end - start
    // 旧曲库的差分人声有时只剩很响的高次泛音。如果模型仍跟着原来
    // 的元音，完全不支持孤立的高音，延续该字。真实跳进或后续换区保留。
    if (left && n.midi - left.midi >= 10 && length <= 32 && (!next || next.midi <= left.midi + 5)) {
      let matches = 0,
        high = 0
      for (let i = start; i < end; i++) {
        if (confidence(i) < 0.34) continue
        const value = detected[bin(i)]!
        if (Math.abs(value - left.midi) < 2.6) matches++
        if (Math.abs(value - n.midi) < 1.5) high++
      }
      if (!high && matches >= Math.max(4, length * 0.32)) {
        left.end = n.end
        continue
      }
    }
    let stable = 0,
      supported = 0,
      weight = 0,
      sum = 0
    for (let i = start; i < end; i++) {
      const diff = pitch[i]! - n.midi
      if (Math.abs(diff) > 1.6) continue
      const q = confidence(i)
      if (q >= 0.72 && Math.abs(diff) < 0.4) stable++
      if (q > 0.55 && Math.abs(diff) <= 0.55) supported++
      const w = levels[i]! * (0.25 + q)
      sum += w * diff
      weight += w
    }
    // 滑入音和字尾下坠保留在连续表情里，不把途经的每个半音都敲出来。
    // 独立短音、清楚稳定的快速音阶及重复咬字保留各自的起点。
    const outside = !tonal(n.midi) && (tonal(n.midi - 1) || tonal(n.midi + 1))
    const scoop = right && !left && right.midi - n.midi >= 8 && stable < length * 0.8
    const articulated =
      !outside &&
      ((pulse && Math.abs(pulse(n.start)) < 0.044 && stable >= length * 0.4) ||
        (length >= 8 && supported >= length * 0.63) ||
        (length >= 9 && !right && supported >= length * 0.5 && stable >= 2))
    const passing =
      length <= limit &&
      (left || right) &&
      !articulated &&
      (stable < 0.52 * length || (outside && stable < 0.8 * length))
    if (passing || (scoop && length <= 12)) {
      if (left && (!right || Math.abs(n.midi - left.midi) <= Math.abs(n.midi - right.midi))) {
        left.end = n.end
      } else if (right) right.start = n.start
      continue
    }
    // 明确的变化音优先于调式。只在短而不稳、落在半音边缘时选相邻的调内音。
    if (outside && length <= 45 && stable < length * 0.42 && weight) {
      // 两个相隔全音的元音可能被合成一个中间半音。只在前后各有
      // 独立的音高中心时分开，避免把真正的半音和颤音吸进调内。
      if (length >= 26 && tonal(n.midi - 1) && tonal(n.midi + 1)) {
        const middle = start + Math.floor(length / 2)
        function side(a: number, b: number) {
          let direction = 0
          for (let i = a; i < b; i++) {
            const diff = pitch[i]! - n.midi
            if (confidence(i) > 0.48 && Math.abs(Math.abs(diff) - 1) < 0.48)
              direction += Math.sign(diff)
          }
          return Math.abs(direction) >= (b - a) * 0.32 ? Math.sign(direction) : 0
        }
        const head = side(start, middle),
          tail = side(middle, end)
        if (head * tail < 0) {
          result.push(
            { ...n, midi: n.midi + head, end: middle / 100 },
            { ...n, midi: n.midi + tail, start: middle / 100 },
          )
          continue
        }
      }
      const bias = Math.log(
        (1 + weightByClass[(n.midi + 1) % 12]!) / (1 + weightByClass[(n.midi - 1) % 12]!),
      )
      const direction = Math.sign(sum / weight + 0.1 * Math.tanh(bias))
      if (tonal(n.midi + direction)) n.midi += direction
    }
    result.push(n)
  }
  const notes = pulse ? repeatSyllables(result, pulse, bpm, pitch, levels, confidence, pcm) : result
  // 练习和演奏以按键时值为准。清辅音会让基频比下个字头提前消失，
  // 允许手指多留一会儿，保留再击间隙，遇到真正的停顿不越过静音。
  for (let i = 1; i < notes.length; i++) {
    const n = notes[i - 1]!,
      next = notes[i]!
    const end = frame(n.end),
      gap = frame(next.start) - end
    if (gap < 4 || gap > 18) continue
    let quiet = 0
    for (let j = end; j < end + gap; j++) {
      quiet = levels[j]! < 0.008 ? quiet + 1 : 0
      if (quiet >= 6) break
    }
    if (quiet >= 6) continue
    n.end = (end + Math.min(11, Math.max(0, gap - (n.midi === next.midi ? 4 : 2)))) / 100
  }
  return notes
}

function repeatSyllables(
  result: Onset[],
  pulse: (t: number) => number,
  bpm: number,
  pitch: Float32Array,
  levels: Float32Array,
  confidence: (i: number) => number,
  pcm: Float32Array,
) {
  const notes: Onset[] = []
  const smoothed = (i: number) => (levels[i - 1]! + 2 * levels[i]! + levels[i + 1]!) / 4
  for (const n of result) {
    const previous = notes.at(-1)
    const shift = pulse(n.start)
    if (
      previous &&
      Math.abs(shift) < 0.058 &&
      n.end - n.start > 0.12 &&
      n.start - previous.start > 0.12 &&
      n.start - previous.end < 0.2
    ) {
      const at = frame(n.start + shift * 0.26) / 100
      if (previous.end >= n.start - 0.025 || previous.end > at) previous.end = at
      n.start = at
    }
    // 同音快念常没有完整的无声帧。在一个拍点周围只挑一个字头。
    const end = frame(n.end)
    for (let beat = n.start + pulse(n.start); beat < n.end; beat += 30 / bpm) {
      const tick = frame(beat)
      if (tick < frame(n.start) + 14 || tick > end - 13) continue
      let valley = tick,
        change = 0,
        q = 1
      for (let i = tick - 4; i <= tick + 4; i++) {
        if (smoothed(i) < smoothed(valley)) valley = i
        q = Math.min(q, confidence(i))
        change = Math.max(change, vowelChange(pcm, i))
      }
      const shoulders = Math.min(
        Math.max(...levels.subarray(valley - 9, valley - 3)),
        Math.max(...levels.subarray(valley + 3, valley + 10)),
      )
      const dip = smoothed(valley) / shoulders
      const consonant = dip < 0.59 && q < 0.68
      const vowel = change > 0.47 && (q < 0.63 || dip < 0.67)
      const layered = change > 0.31 && q < 0.5 && dip < 0.7
      if (shoulders < 0.025 || !(consonant || vowel || layered)) continue
      const at = Math.round((tick + valley) / 2)
      // 清辅音可以延续数帧，用两侧的小窗口确认同音。
      const matches = (j: number) =>
        pitch.subarray(j - 3, j + 4).filter((m) => Math.abs(m - n.midi) < 1.6).length >= 3
      if (!matches(at - 6) || !matches(at + 6)) continue
      notes.push({ ...n, end: at / 100 })
      n.start = at / 100
    }
    notes.push(n)
  }
  return notes
}
