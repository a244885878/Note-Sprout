import type { Expression } from '../../library/score/expression'
import { analysisRate, type Onset } from '../pitch/pitch'
import { glideColor } from '../vocal/vowel'

// 只测伴奏里和琴声重叠的频段，不改伴奏波形。两级高通降低底鼓和低音的
// 影响。按 100 ms 存能量前缀和，取起音周围约 1.7 秒，避免跟着每一拍抽动。
export function backingLevel(stems: Float32Array[]) {
  // 从旧分轨恢复时，三个参数指向同一条伴奏，只能计一次。
  const sources = [...new Set(stems)]
  const size = analysisRate / 10
  const length = Math.max(0, ...sources.map((x) => x.length))
  const sum = new Float64Array(1 + Math.ceil(length / size))
  let x = 0,
    y = 0,
    total = 0
  for (let k = 1; k < sum.length; k++) {
    for (let i = (k - 1) * size; i < Math.min(k * size, length); i++) {
      let input = 0
      for (const signal of sources) input += signal[i] ?? 0
      x += 0.125 * (input - x)
      y += 0.125 * (input - x - y)
      total += (input - x - y) ** 2
    }
    sum[k] = total
  }
  return (start: number) => {
    const t = Math.round(start * 10)
    const left = Math.max(0, t - 7),
      right = Math.min(sum.length - 1, t + 10)
    if (right <= left) return -96
    const mean = (sum[right]! - sum[left]!) / ((right - left) * size)
    // 低于乐句平均响度的片段仍保持原来的轻重。只有触键前后约两百
    // 毫秒的伴奏明显更响时才稍作补偿，不能跟着单个鼓点突然变强。
    const local = t >= 0 && t + 2 <= right ? (sum[t + 2]! - sum[t]!) / (2 * size) : mean
    const pressure = mean + 0.42 * Math.max(0, Math.min(mean * 2, local - mean))
    return Math.max(-96, Math.min(0, Math.round(10 * Math.log10(pressure))))
  }
}

// 录音中持续元音的响度不能直接当成每次敲键的力度。以一口气为界，
// 按前后一拍的音高、时值和响度找重心，弱起、经过音和收句轻带。
export function dynamics(
  notes: (Onset & { velocity: number })[],
  bpm: number,
  offset: number,
  strong?: (t: number) => boolean,
  levels?: Float32Array,
) {
  const beat = 60 / bpm
  const sorted = notes.map((n) => n.velocity).sort((a, b) => a - b)
  const centerLevel = sorted[Math.floor(sorted.length * 0.65)] ?? 80
  // 同样响的字头，拖得长、尾巴带气时整音平均值会低得多。取前半拍的
  // 有效值来控制触键，分别比较全曲和局部强弱，不把每一拍都弹成重音。
  const attacks =
    levels &&
    notes.map((n) => {
      const from = Math.round(n.start * 100)
      const to = Math.min(
        Math.round(n.end * 100),
        from + Math.min(18, Math.round(beat * 50)),
        levels.length,
      )
      let energy = 0
      for (let j = from; j < to; j++) energy += levels[j]! ** 2
      return 10 * Math.log10(Math.max(1e-8, energy / Math.max(1, to - from)))
    })
  const reference = attacks?.slice().sort((a, b) => a - b)[Math.floor(notes.length * 0.6)] ?? 0
  const strengths = notes.map((note, i) => {
    const attack = attacks?.[i] ?? 0
    let emphasis = 0
    let count = 1,
      center = note.midi,
      volume = note.velocity
    let before = 0,
      after = 0
    for (const direction of [-1, 1]) {
      let current = note
      for (let j = i + direction; notes[j]; j += direction) {
        const other = notes[j]!
        const gap = direction < 0 ? current.start - other.end : other.start - current.end
        const distance = Math.abs(other.start - note.start) / beat
        if (gap > 0.24 || distance > 1.6) break
        const weight = 1 / (1 + distance)
        center += other.midi * weight
        volume += other.velocity * weight
        if (attacks) emphasis += weight * Math.max(-5, Math.min(5, attack - attacks[j]!))
        count += weight
        if (direction < 0) before++
        else after++
        current = other
      }
    }
    const stretch = Math.min(1, (note.end - note.start) / beat)
    const slope = Math.min(6, Math.max(-6, (note.midi - center / count) * 2))
    const repeat = before && notes[i - 1]!.midi === note.midi
    // 连续同键也分轻重，弱拍轻带，长音、拍头与上行的落脚音保持支撑。
    const phase = (note.start / beat) * 2 - offset
    const pulse = Math.cos(Math.PI * phase)
    const edge = !before ? -1 : after ? 0 : -5
    const repeated = repeat ? (pulse < 0 ? -4 : -2) : 0
    const measure = Math.cos((Math.PI * phase) / 2) * 1.5
    const support = strong?.(note.start) ? 4 : 0
    const accent =
      support + 7 * (stretch - 0.58) + 0.45 * slope + edge + pulse * 2.4 + repeated + measure
    // 分轨输入的绝对电平随母带而变。相对整曲和附近一拍定力度，防止
    // 较小的字头和释放前的短音被多次扣减后淹没在乐队中。
    const level = note.velocity * 0.58 + (volume / count) * 0.42
    const strength = (level - centerLevel) * 0.72 + accent
    const played = attacks
      ? 3 + strength * 0.61 + 2 * Math.max(-7, Math.min(6, attack - reference)) + emphasis / count
      : strength
    return Math.max(42, Math.min(87, Math.round(69 + played)))
  })
  phraseShape(notes, strengths, beat, offset)
  notes.forEach((n, i) => {
    const prev = notes[i - 1]
    const strength = strengths[i]!
    n.velocity = strength
    if (!levels || !prev || n.start - prev.end > 0.075 || strength <= 49) return
    // 同一元音里的回转、经过音要轻带。若换字时有明显收音，保留字头的力度。
    const length = (n.end - n.start) / Math.min(0.52, beat)
    const turn = Math.min(1, Math.max(0, (0.43 - length) / 0.19))
    const same = prev.midi === n.midi
    if (!turn && !same) return
    const at = Math.round(n.start * 100)
    if (at < 4 || at + 4 >= levels.length) return
    const left = Math.max(...levels.subarray(Math.max(0, at - 10), at - 3))
    const right = Math.max(...levels.subarray(at + 3, Math.min(at + 10, Math.round(n.end * 100))))
    const dip = Math.min(...levels.subarray(at - 3, at + 4))
    const link = Math.min(1, dip / Math.max(0.01, Math.min(left, right)))
    const touch = turn * (0.13 + 0.38 * link) + (same ? 0.11 + 0.19 * link : 0)
    n.velocity = Math.round(strength - (strength - 49) * touch)
  })
  if (attacks) {
    followAccents(notes, attacks, beat)
    softenReplies(notes, attacks, reference, beat)
  }
}

// 贴键处理会压窄力度差。连续同键按原声的字头补回局部重音，
// 不给均匀的长元音硬加交替重拍，也不改变按键次数和时间。
function followAccents(notes: (Onset & { velocity: number })[], attacks: number[], beat: number) {
  let i = 0
  while (i < notes.length) {
    const first = i++
    while (
      i < notes.length &&
      notes[i]!.midi === notes[first]!.midi &&
      notes[i]!.start - notes[i - 1]!.end < 0.075 &&
      notes[i]!.start - notes[i - 1]!.start < beat
    )
      i++
    if (i - first < 3) continue
    for (let k = first; k < i; k++) {
      const left = attacks[Math.max(first, k - 1)]!
      const right = attacks[Math.min(i - 1, k + 1)]!
      const accent = Math.max(-7, Math.min(6, (attacks[k]! * 2 - left - right) * 1.6))
      notes[k]!.velocity = Math.round(Math.max(42, Math.min(88, notes[k]!.velocity + accent)))
    }
  }
}

// 响句后紧接的轻声应答，若整组都比主句低，保留两句的远近。
// 只看短答句，换气后的新段、持续弱唱和孤立的弱起不再压低。
function softenReplies(
  notes: (Onset & { velocity: number })[],
  attacks: number[],
  reference: number,
  beat: number,
) {
  let i = 0
  while (i < notes.length) {
    if (attacks[i]! >= reference - 4) {
      i++
      continue
    }
    const first = i++
    let total = attacks[first]!
    while (
      i < notes.length &&
      attacks[i]! < reference - 4 &&
      notes[i]!.start - notes[i - 1]!.end < 0.16
    )
      total += attacks[i++]!
    const start = notes[first]!.start
    const span = (notes[i - 1]!.end - start) / beat
    if (
      i - first < 3 ||
      span < 1 ||
      span > 4.5 ||
      first === 0 ||
      start - notes[first - 1]!.end > 0.16
    )
      continue
    let peak = -Infinity
    let count = 0
    for (let j = first - 1; j >= 0 && notes[j]!.end > start - 2 * beat; j--) {
      if (notes[j + 1]!.start - notes[j]!.end > 0.16) break
      peak = Math.max(peak, attacks[j]!)
      count++
    }
    if (count < 2 || peak < reference - 1.5) continue
    const difference = Math.min(reference, peak) - total / (i - first)
    if (difference <= 3) continue
    const scale = Math.max(0.71, 1 - (difference - 3) * 0.065)
    for (let j = first; j < i; j++)
      notes[j]!.velocity = Math.max(32, Math.round(notes[j]!.velocity * scale))
  }
}

type VoiceSource = { voice: Float32Array; levels: Float32Array; detected: Float32Array }
type PlayedNote = Onset & { velocity: number }
const frame = (j: number) => 2 * Math.round((j * 10 + 5) / 16)

// 长元音滑向下一键时，前一根琴弦已经衰减。按人声在交界两侧的实际
// 强弱变化估算多出来的槌击重音。只记录钢琴需要的修正，保留谱面力度。
function pianoTransition(left: PlayedNote, right: PlayedNote, source: VoiceSource) {
  const length = left.end - left.start
  const interval = right.midi - left.midi
  if (
    length < 0.26 ||
    !interval ||
    Math.abs(interval) > 4 ||
    right.start - left.end > 0.025 ||
    right.end - right.start < 0.09
  )
    return
  const { detected, levels, voice } = source
  const at = Math.round(right.start * 100)
  if (at < 8 || at + 9 > levels.length) return
  const raw = (i: number) => detected[frame(i)]!
  // 至少有三次连续向目标键移动的迹象，不能是跳音、颤音或交叠的另一个声部。
  const direction = Math.sign(interval)
  let moved = 0,
    reverse = 0
  for (let i = at - 6; i <= at + 6; i++) {
    if ((detected[frame(i) + 1] ?? 0) < 0.55) return
    if (i === at - 6) continue
    const step = direction * (raw(i) - raw(i - 1))
    if (step > 1.1) return
    if (step > 0.09) moved++
    if (step < 0) reverse -= step
  }
  if (
    moved < 3 ||
    reverse > 0.65 ||
    direction * (raw(at + 6) - raw(at - 6)) < Math.abs(interval) * 0.58
  )
    return
  function power(from: number, to: number) {
    let sum = 0
    for (let i = from; i < to; i++) sum += levels[i]! ** 2
    return sum / (to - from)
  }
  const before = power(at - 6, at - 1)
  const after = power(at, at + 9)
  const quiet = Math.min(before, after)
  if (quiet < 0.0001 || power(at - 2, at + 2) < 0.54 * quiet || glideColor(voice, at, raw) > 0.41)
    return
  // 钢琴的振幅随力度的 1.25 次方变化。旧弦自然衰减按中音区估计，
  // 给真实渐强留足空间，每根弦最多只调整 2 dB。
  const decay = Math.min(5, 9 * (length - 0.14))
  const difference =
    decay + 25 * Math.log10(right.velocity / left.velocity) - 10 * Math.log10(after / before)
  const excess = Math.min(4, 10 * (length - 0.15), difference - 0.4)
  if (excess >= 0.5) return Math.round(excess * 10) / 10
}

// 两个音都唱稳的滑音保留两次落键。沿原始 10 ms 曲线检查交接前后各
// 50 ms，音高连续滑向长音时才轻带前一键。换气、回转或跳进不减力。
export function shapeGlides(
  notes: PlayedNote[],
  expression: Expression[],
  bpm: number,
  source?: VoiceSource,
) {
  function onsetPower(n: Onset, levels: Float32Array) {
    const from = Math.round(n.start * 100)
    const to = Math.min(from + 9, Math.round(n.end * 100), levels.length)
    let power = 0
    for (let i = from; i < to; i++) power += levels[i]! ** 2
    return power / Math.max(1, to - from)
  }
  for (let i = 0; i + 1 < notes.length; i++) {
    const note = notes[i]!,
      next = notes[i + 1]!
    const length = note.end - note.start
    const span = (next.midi - note.midi) * 100
    if (
      !span ||
      Math.abs(span) > 200 ||
      next.start - note.end > 0.02 ||
      length > Math.min(0.22, 30 / bpm) ||
      next.end - next.start < Math.max(0.2, 1.4 * length)
    )
      continue
    const left = expression[i]!,
      right = expression[i + 1]!
    if (
      left.step !== 0.01 ||
      right.step !== 0.01 ||
      left.cents.length < 5 ||
      right.cents.length < 5
    )
      continue
    const bridge = Math.min(...left.levels.slice(-4), ...right.levels.slice(0, 4))
    if (bridge < 0.62) continue
    const arc = [...left.cents.slice(-5), ...right.cents.slice(0, 5).map((v) => v + span)]
    if (Math.abs(arc[0]!) > 45 || Math.abs(arc.at(-1)! - span) > 45) continue
    const steps = arc.slice(1).map((value, j) => (value - arc[j]!) / span)
    const moving = steps.filter((d) => d > 0.04).length
    if (steps.every((d) => d >= -0.05 && d <= 0.42) && moving >= 5) {
      const weight = Math.min(1, (bridge - 0.62) / 0.3)
      const reduction = Math.min(8, Math.max(0, note.velocity - Math.max(50, next.velocity * 0.81)))
      note.velocity -= Math.round(weight * reduction)
    }
    // 一个字唱过两个键时，第二次敲击叠在前一根弦的余音上。按两次
    // 起音最初 90 ms 的实际强弱分配力度，保留真正的渐强和换字重音。
    if (
      !source ||
      bridge < 0.75 ||
      moving < 4 ||
      Math.max(...steps) > 0.55 ||
      steps.reduce((sum, d) => sum + Math.max(0, -d), 0) > 0.2
    )
      continue
    // 曲线会在气口做插值。还需核实原始检测帧连贯，且两边的元音相似。
    const { voice, levels, detected } = source
    const at = Math.round(next.start * 100)
    const raw = (j: number) => detected[frame(j)]!
    let clear = true
    for (let j = at - 5; j <= at + 5; j++) {
      if (
        (detected[frame(j) + 1] ?? 0) < 0.55 ||
        (j > at - 5 && Math.abs(raw(j) - raw(j - 1)) > 0.9)
      )
        clear = false
    }
    if (!clear || glideColor(voice, at, raw) > 0.38) continue
    const leftPower = onsetPower(note, levels)
    const rightPower = onsetPower(next, levels)
    if (Math.min(leftPower, rightPower) < 1e-5) continue
    // 钢琴增益随力度的 1.25 次方变化。给前一音的余响留约 0.65 dB。
    const ratio = 0.94 * (rightPower / leftPower) ** 0.4
    const target = note.velocity * ratio
    if (target >= next.velocity) continue
    const shared = (note.velocity + next.velocity - 5) / (1 + ratio)
    note.velocity = Math.round(Math.min(note.velocity + 5, Math.max(note.velocity, shared)))
    next.velocity = Math.round(Math.min(next.velocity, Math.max(next.velocity - 12, 46, target)))
  }
  if (source) {
    for (let i = 1; i < notes.length; i++) {
      const amount = pianoTransition(notes[i - 1]!, notes[i]!, source)
      if (amount) expression[i]!.pianoJoinDb = amount
    }
  }
}

// 在一口气里找落脚音。长句优先从长音或下一次强拍处分开，短句不强行分组。
// 让重心前的音渐强、收尾回落，保留原有的切分和局部咬字重音。
function phraseShape(
  notes: (Onset & { velocity: number })[],
  strengths: number[],
  beat: number,
  offset: number,
) {
  let first = 0
  while (first < notes.length) {
    let end = first + 1
    for (; end < notes.length; end++) {
      const prev = notes[end - 1]!,
        next = notes[end]!
      const span = (next.start - notes[first]!.start) / beat
      const gap = next.start - prev.end
      if (gap > Math.min(0.22, beat * 0.5) || prev.end - prev.start > beat * 1.45) break
      if (
        span > 3.5 &&
        (gap > 0.07 ||
          prev.end - prev.start > beat * 0.87 ||
          Math.cos(Math.PI * (next.start / beat - offset / 2)) > 0.8 ||
          span > 5.5)
      )
        break
    }
    if (end - first >= 3) {
      const t = notes[first]!.start
      const duration = notes[end - 1]!.start - t
      let best = -Infinity,
        peak = first
      for (let i = first; i < end; i++) {
        const n = notes[i]!
        const position = (n.start - t) / duration
        const score =
          strengths[i]! * 0.55 +
          n.midi * 1.4 +
          Math.min(1, (n.end - n.start) / beat) * 5 -
          48 * (position - 0.53) ** 2
        if (score > best) {
          best = score
          peak = i
        }
      }
      for (let i = first; i < end; i++) {
        const distance =
          i <= peak
            ? (peak - i) / Math.max(1, peak - first)
            : (i - peak) / Math.max(1, end - 1 - peak)
        const depth = Math.min(1, (end - first) / 5)
        const shape = (4 - 10 * distance ** 1.25) * depth
        strengths[i] = Math.round(Math.min(88, Math.max(42, strengths[i]! + shape)))
      }
    }
    first = end
  }
}
