import { layeredVoice, recoverAccents } from './articulation'
import { tonalPrior } from '../arrangement/harmony'
import { vocalAttack } from './lead'
import { peak } from '../layers/unison'
import { vowelBoundary } from './vowel'
import type { Onset } from '../pitch/pitch'

const frame = (t: number) => Math.round(t * 100)

// 收字时有时会连续滑低数个半音。只有在响度下降、滑动横跨分音点，
// 且没有在低音上停稳时才合回前一个键。真正的跳进和短倚音仍独立。
function fallingTail(prev: Onset, note: Onset, pitch: Float32Array, levels: Float32Array) {
  const start = frame(note.start),
    end = frame(note.end)
  const drop = prev.midi - note.midi
  if (drop < 3 || drop > 9 || end - start > 18 || prev.end - prev.start < 0.15) return false
  const before = Math.max(...levels.subarray(start - 15, start))
  const after = Math.max(...levels.subarray(start, end))
  if (after > before * 0.83 || !after) return false
  const points = pitch.subarray(start - 14, end).filter(Boolean)
  if (points.length < 14 || points.at(-1)! > note.midi + 0.15) return false
  if (pitch.subarray(start, end).filter((p) => Math.abs(p - note.midi) <= 0.55).length >= 6)
    return false
  let falling = 0
  for (let i = 1; i < points.length; i++) {
    const change = points[i - 1]! - points[i]!
    if (change > 0.18 && change < 1.5) falling++
    if (change < -0.9) return false
  }
  return falling >= 7 && points[0]! - points.at(-1)! >= drop - 0.4
}

// 快句里清辅音可能只给元音留下八到十帧。前后均有独立的响度峰，
// 中间至少收弱一半，才把已唱稳的短音保留下来。持续滑尾不会重新起声。
function shortAttack(levels: Float32Array, start: number, end: number) {
  if (start < 5) return false
  const before = Math.max(...levels.subarray(Math.max(0, start - 14), start - 2))
  // 至少连续两帧收弱，滤掉低音周期造成的单帧凹口。
  const dip = Math.max(levels[start]!, Math.min(levels[start - 1]!, levels[start + 1]!))
  const after = Math.max(...levels.subarray(start + 2, end))
  return after > Math.max(0.02, before * 0.5) && Math.min(before, after) > dip * 2
}

// 新一句的弱起可能和前一句的混响重叠，导致模型只在换音前看见数帧基音。
// 只有前声部已经减弱、新声部有独立基音和明显的音量台阶时才向前找起点。
function pickup(
  previous: Onset,
  n: Onset,
  levels: Float32Array,
  pitch: Float32Array,
  pcm: Float32Array,
) {
  const start = frame(n.start)
  const from = Math.max(frame(previous.start) + 12, start - 17)
  if (from + 7 > start || n.midi < 39 || n.midi > 84) return
  const above = Math.max(...levels.subarray(start, frame(n.end)))
  if (above < 0.03) return
  let support = 0
  for (let i = start; i < frame(n.end); i++)
    if (Math.abs(pitch[i]! - n.midi) < 0.8 && levels[i]! > above * 0.42) support++
  if (support < 3) return
  let at = start
  while (at > from && levels[at - 1]! > above * 0.25) at--
  if (at === from || start - at < 5 || at > frame(previous.end)) return
  let matching = 0
  for (let i = at; i < start; i++) {
    const root = peak(pcm, i, n.midi - 2, n.midi + 2, 0.15)
    if (Math.abs(root - n.midi) < 1.9) matching++
  }
  if (matching < 3) return
  previous.end = n.start = at / 100
}

// 对比字头两侧各 40 ms 的短时自相关。用能量归一化后，单纯的渐强、
// 渐弱不会被当成韵母改变。只在候选拍点计算，避免整曲逐帧做频谱分析。
function vowelChange(pcm: Float32Array, i: number) {
  const center = i * 80 + 40
  if (center < 480 || center + 480 > pcm.length) return 0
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
  // 保存未校正的起点，前面一个字的移动不能改变后面的参照。
  const beats = notes
    .filter((n) => n.end - n.start >= 0.11)
    .map(({ start }) => ({ start, x: Math.cos(start * angle), y: Math.sin(start * angle) }))
  if (beats.length < 12) return
  const x = beats.reduce((sum, b) => sum + b.x, 0)
  const y = beats.reduce((sum, b) => sum + b.y, 0)
  const length = Math.hypot(x, y)
  const clamp = (v: number) => Math.max(0, Math.min(1, v))
  // 全曲节拍从不清楚到稳定时逐渐采信。避免一次转码的细微变化，
  // 就让所有延音同时开启或关闭按拍分字。
  const confidence = clamp((length / beats.length - 0.2) / 0.18)
  if (!confidence) return
  const origin = Math.atan2(y, x) / angle
  const shift = (t: number) => origin + Math.round((t - origin) / step) * step - t
  function weight(t: number) {
    if (confidence === 1) return 1
    // 只在不确定时看前后三小节。把局部起音投影到全曲拍点方向，
    // 反拍或稀疏的字头不够支持在长音中再次击键。
    const radius = step * 24
    let lo = 0,
      hi = beats.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (beats[mid]!.start < t - radius) lo = mid + 1
      else hi = mid
    }
    let sum = 0,
      count = 0
    for (let i = lo; i < beats.length && beats[i]!.start <= t + radius; i++) {
      const b = beats[i]!
      sum += (b.x * x + b.y * y) / length
      count++
    }
    const support = sum / Math.max(12, count)
    return clamp(confidence + (3 * support - 1) * confidence * (1 - confidence))
  }
  return { shift, weight }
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
    const previous = result.at(-1)
    if (
      previous &&
      Math.abs(n.midi - previous.midi) >= 3 &&
      n.start - previous.end >= 0.04 &&
      n.start - previous.end < 0.16 &&
      n.end - n.start < 0.12
    )
      pickup(previous, n, levels, pitch, pcm)
    vocalAttack(n, pitch, levels, confidence)
    const start = frame(n.start),
      end = frame(n.end)
    const next = input[index + 1]
    const left = previous && start - frame(previous.end) <= 3 ? previous : undefined
    const right = next && frame(next.start) - end <= 3 ? next : undefined
    const length = end - start
    // 换气中的极短孤立泛音，两侧都有静音且远离下一字。强拍短音不受影响。
    if (
      length <= 6 &&
      previous &&
      next &&
      n.start - previous.end > 0.2 &&
      next.start - n.end > 0.07 &&
      Math.abs(next.midi - n.midi) >= 5 &&
      Math.max(...levels.subarray(start, end)) <
        0.42 * Math.max(...levels.subarray(frame(next.start), frame(next.start) + 20)) &&
      !pitch.subarray(start, end).some((_, i) => confidence(i + start) > 0.8)
    )
      continue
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
      matching = 0,
      weight = 0,
      sum = 0
    for (let i = start; i < end; i++) {
      const diff = pitch[i]! - n.midi
      if (Math.abs(diff) > 1.6) continue
      const q = confidence(i)
      if (q >= 0.72 && Math.abs(diff) < 0.4) stable++
      if (q > 0.55 && Math.abs(diff) <= 0.55) supported++
      if (q >= 0.4 && Math.abs(diff) < 0.45 && Math.abs(detected[bin(i)]! - n.midi) < 0.5)
        matching++
      const w = levels[i]! * (0.25 + q)
      sum += w * diff
      weight += w
    }
    // 滑入音和字尾下坠保留在连续表情里，不把途经的每个半音都敲出来。
    // 独立短音、清楚稳定的快速音阶及重复咬字保留各自的起点。
    const outside = !tonal(n.midi) && (tonal(n.midi - 1) || tonal(n.midi + 1))
    const scoop = right && !left && right.midi - n.midi >= 8 && stable < length * 0.8
    // 短促跳进的两端容易被前后音压住。中心唱稳、两条音高曲线一致，
    // 又明显重于邻音或回到原键时，保留这次跳进。
    const jump =
      left &&
      right &&
      right.midi !== n.midi &&
      length <= limit &&
      Math.abs(n.midi - left.midi) >= 2 &&
      Math.abs(n.midi - left.midi) <= 7 &&
      stable >= 4 &&
      matching >= length * 0.8 &&
      (left.midi === right.midi ||
        Math.max(...levels.subarray(start, end)) >
          1.15 *
            Math.max(
              ...levels.subarray(Math.max(0, start - 8), start),
              ...levels.subarray(end, end + 8),
            ))
    const articulated =
      jump ||
      (!outside &&
        ((pulse &&
          stable >= length * 0.4 &&
          Math.abs(pulse.shift(n.start)) < 0.044 * pulse.weight(n.start)) ||
          (length >= 8 && supported >= length * 0.63) ||
          (length >= 9 && !right && supported >= length * 0.5 && stable >= 2) ||
          (left &&
            left.midi !== n.midi &&
            Math.abs(left.midi - n.midi) <= 5 &&
            length >= 8 &&
            length <= limit &&
            supported >= length * 0.5 &&
            stable >= 2 &&
            shortAttack(levels, start, end))))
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
      // 调内偏好只能辅助判断半音边界。旧逻辑只看正负号，偏离几个音分
      // 也会整键移调，把贴着目标音的倚音扩大为一次全音跳进。
      const drift = sum / weight + 0.1 * Math.tanh(bias)
      const direction = Math.sign(drift)
      const clear = supported >= Math.max(7, length * 0.51)
      if ((!clear || Math.abs(drift) >= 0.34) && tonal(n.midi + direction)) n.midi += direction
    }
    if (left && fallingTail(left, n, pitch, levels)) left.end = n.end
    else result.push(n)
  }
  const notes = pulse
    ? repeatSyllables(result, pulse, bpm, pitch, levels, confidence, pcm, detected)
    : result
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
  return recoverAccents(notes, pitch, levels, detected)
}

function repeatSyllables(
  result: Onset[],
  pulse: NonNullable<ReturnType<typeof phrasingPulse>>,
  bpm: number,
  pitch: Float32Array,
  levels: Float32Array,
  confidence: (i: number) => number,
  pcm: Float32Array,
  detected: Float32Array,
) {
  const notes: Onset[] = []
  const smoothed = (i: number) => (levels[i - 1]! + 2 * levels[i]! + levels[i + 1]!) / 4
  for (const n of result) {
    const previous = notes.at(-1)
    const shift = pulse.shift(n.start)
    const weight = pulse.weight(n.start)
    const pull = weight ** 2
    if (
      previous &&
      Math.abs(shift) < 0.058 * pull &&
      n.end - n.start > 0.12 &&
      n.start - previous.start > 0.12 &&
      n.start - previous.end < 0.2
    ) {
      const at = frame(n.start + shift * 0.26 * pull) / 100
      if (previous.end >= n.start - 0.025 * pull || previous.end > at) previous.end = at
      n.start = at
    }
    // 同音快念常没有完整的无声帧。在一个拍点周围只挑一个字头。
    const end = frame(n.end)
    for (let beat = n.start + pulse.shift(n.start); weight > 0 && beat < n.end; beat += 30 / bpm) {
      const tick = frame(beat)
      if (tick < frame(n.start) + 14 || tick > end - 9) continue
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
      // 拍点越不确定，越需要同时听到音色改变、收音和足够长的后一个元音。
      const doubt = 1 - weight
      const distinct =
        change > 0.42 &&
        dip < 0.63 &&
        tick - frame(n.start) >= 16 &&
        end - tick >= 13 &&
        shoulders > 0.04
      if (!distinct && (change < doubt || dip * doubt > 0.2 || end - tick < 9 + 10 * doubt))
        continue
      const consonant = dip < 0.59 && q < 0.68
      const vowel = change > 0.47 && (q < 0.63 || dip < 0.67)
      const layered = change > 0.31 && q < 0.5 && dip < 0.7
      // 两条声部相互填满字间的低谷。只有上下八度都在且元音有变化时，
      // 才放宽对音量下降的要求。下方仍需两侧都有本音的独立证据。
      const accent =
        shoulders > 0.04 &&
        q < 0.7 &&
        (change > 0.36 || (dip < 0.73 && change > 0.18)) &&
        layeredVoice(detected, tick, n.midi)
      if (shoulders < 0.025 || (tick > end - 13 && !consonant)) continue
      let boundary = valley
      if (!(consonant || vowel || layered || accent)) {
        if (shoulders < 0.04 || change < 0.21) continue
        const shift = vowelBoundary(pcm, n.midi, tick)
        // 基频稳定或两字之间有明显收音时，较小的元音变化也可能是新字。
        // 弱尾音和单纯的渐强不能靠相同的音高获得这一加权。
        const stable = dip < 1 ? Math.max(0, Math.min(1, (q - 0.75) / 0.2)) : 0
        const breakWeight = Math.max(0, Math.min(1, (0.82 - dip) / 0.16))
        const support = shoulders < 0.085 && q < 0.88 ? 0 : Math.max(stable, breakWeight * q)
        if (!shift || shift.change < 0.39 - 0.11 * support) continue
        boundary = shift.at
      }
      const at = Math.min(end - 9, Math.round((tick + boundary) / 2))
      // 清辅音可以持续近一百毫秒。用本音范围内的两侧元音复核，
      // 不借用下一键的基频，也不把长颤音按拍拆开。
      const matches = (a: number, b: number) =>
        pitch.subarray(a, b).filter((m) => Math.abs(m - n.midi) < 1.35).length >= 4
      if (
        !matches(Math.max(frame(n.start), at - 15), at - 1) ||
        !matches(at + 1, Math.min(end, at + 14))
      )
        continue
      notes.push({ ...n, end: at / 100 })
      n.start = at / 100
    }
    notes.push(n)
  }
  return notes
}
