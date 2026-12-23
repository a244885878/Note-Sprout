import type { Onset } from './pitch'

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
  const strengths = notes.map((note, i) => {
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
    const edge = !before ? -2 : after ? 0 : -8
    const repeated = repeat ? (pulse < 0 ? -7 : -3) : 0
    const measure = Math.cos((Math.PI * phase) / 2) * (repeat ? 6 : 3)
    const support = strong?.(note.start) ? 6 : 0
    const accent =
      support + 13 * (stretch - 0.58) + 0.8 * slope + edge + pulse * 5 + repeated + measure
    // 分轨输入的绝对电平随母带而变。相对整曲和附近一拍定力度，防止
    // 较小的字头和释放前的短音被多次扣减后淹没在乐队中。
    const level = note.velocity * 0.48 + (volume / count) * 0.52
    return Math.max(39, Math.min(96, Math.round(73 + (level - centerLevel) * 0.85 + accent)))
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
        const shape = (6 - 15 * distance ** 1.25) * depth
        strengths[i] = Math.round(Math.min(97, Math.max(39, strengths[i]! + shape)))
      }
    }
    first = end
  }
}
