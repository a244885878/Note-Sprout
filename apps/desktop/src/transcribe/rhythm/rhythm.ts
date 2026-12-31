import { peak } from '../layers/unison'
import type { Onset } from '../pitch/pitch'
import { lateAttack } from '../pitch/keyEvidence'
import { openingDelay } from '../vocal/vowel'

const tick = (seconds: number) => Math.round(seconds * 100)
const modelIndex = (i: number) => 2 * Math.round((10 * i + 5) / 16)

// 辅音已经开始滑向下一键时，敲下钢琴可能抢在元音前面。仅当该键
// 的起音峰和分轨中的实际开口都靠后时微调。给琴槌的起音留出提前量，
// 保留至少 100 ms 的原音，换气、短音和跳进沿用原来的时间。
export function alignLinkedOnsets(
  notes: Onset[],
  map: Uint8Array,
  pcm: Float32Array,
  detected: Float32Array,
  levels: Float32Array,
) {
  for (let i = 1; i < notes.length; i++) {
    const note = notes[i]!,
      prior = notes[i - 1]!
    const start = tick(note.start)
    const gap = start - tick(prior.end)
    const step = Math.abs(note.midi - prior.midi)
    if (gap < 0 || gap > 6 || step > 4 || tick(note.end) - start < 13) continue
    const attack = lateAttack(map, note)
    if (!attack) continue
    const level = Math.max(...levels.subarray(start, start + 11))
    if (level < 0.015) continue
    const cue = openingDelay(pcm, start)
    if (!cue || Math.abs(cue - attack) > 4.8) continue
    const move = Math.min(3, Math.round(0.65 * (cue - 1)))
    // 新音已经清晰发声时不能截掉字头。同键连唱时前一字也有相同基频。
    let sounding = false
    for (let t = start; step && t < start + move; t++) {
      const index = modelIndex(t)
      if (
        detected[index + 1]! > 0.55 &&
        Math.abs(detected[index]! - note.midi) < 0.58 &&
        levels[t]! > level * 0.5
      )
        sounding = true
    }
    if (sounding) continue
    note.start = (start + move) / 100
    if (!gap) prior.end = note.start
  }
}

function smoothed(levels: Float32Array, j: number) {
  return ((levels[j - 1] ?? 0) + 2 * (levels[j] ?? 0) + (levels[j + 1] ?? 0)) / 4
}

// 辅音和元音之间可能相隔几十毫秒。先在元音前留一两帧，供后续分辨
// 同键换字和连音，连续滑音不吸附到节拍或波峰。
export function alignAttacks(
  notes: Onset[],
  levels: Float32Array,
  pitch: Float32Array,
  detected: Float32Array,
) {
  const level = (j: number) => smoothed(levels, j)
  for (const [i, n] of notes.entries()) {
    const prev = notes[i - 1]
    const at = tick(n.start),
      end = tick(n.end)
    const first = Math.max(0, at - 8, prev ? tick(prev.start) + 9 : 0)
    const gap = prev ? at - tick(prev.end) : Infinity
    const last = Math.min(at + (gap >= 18 ? 15 : 11), end - 10)
    let peak = 0
    for (let j = at; j < Math.min(end, at + 18); j++) peak = Math.max(peak, level(j))
    if (peak < 0.018) continue
    let dip = -1
    for (let j = first; j <= last; j++) {
      if (level(j) < 0.32 * peak) dip = j
      if (dip < 0 || level(j) < 0.46 * peak) continue
      const target = Math.max(first, j - (j > at + 3 ? 2 : 1))
      if (Math.abs(target - at) < 2 || target - dip > 4) break
      // 排除吸气、鼓点串音与弱起后才出现的第二个字。只在新的元音
      // 连续发声、原来的边界没有另一个稳定音高时挪动按键。
      let voiced = 0,
        open = 0
      for (let k = j; k < Math.min(j + 8, end); k++) {
        if (level(k) > 0.65 * peak) open++
        const q = detected[modelIndex(k) + 1] ?? 0
        if (q > 0.4 && Math.abs(pitch[k]! - n.midi) < 1.6) voiced++
      }
      if (voiced < 4 || open < 3) break
      const displaced = target > at ? n : prev
      let stable = 0
      if (displaced) {
        for (let k = Math.min(at, target); k < Math.max(at, target); k++) {
          if (
            k < tick(displaced.end) &&
            level(k) > peak * 0.4 &&
            Math.abs(pitch[k]! - displaced.midi) < 0.64
          )
            stable++
        }
      }
      if (stable > 1) break
      n.start = target / 100
      if (prev && (prev.end > n.start || (gap <= 2 && target - at <= 6))) prev.end = n.start
      break
    }
  }
}

// 分音、并音都完成后，将辅音里的触键落在元音的上升沿。最多移动
// 两帧，保留弱起、气口和短音，连着的两音共享同一个换指时刻。
export function alignVowelOnsets(
  notes: Onset[],
  levels: Float32Array,
  pitch: Float32Array,
  detected: Float32Array,
) {
  const level = (j: number) => smoothed(levels, j)
  for (const [i, note] of notes.entries()) {
    const start = tick(note.start)
    const end = Math.min(tick(note.end), levels.length)
    if (start < 2 || end - start < 10) continue
    let peak = 0
    for (let j = start; j < Math.min(start + 11, end); j++) peak = Math.max(peak, level(j))
    if (peak < 0.012) continue
    let edge = start
    while (edge < start + 5 && level(edge) < 0.62 * peak) edge++
    if (edge === start || edge >= start + 5 || level(edge) < 1.32 * level(edge - 2)) continue

    // 不能只跟着响度走。连续两个检测帧落在目标音附近才认作开口。
    let voiced = false
    for (let k = modelIndex(edge); k < modelIndex(edge + 4); k += 2) {
      if (
        detected[k + 1]! > 0.5 &&
        Math.abs(detected[k]! - note.midi) < 1.65 &&
        detected[k + 3]! > 0.5 &&
        Math.abs(detected[k + 2]! - note.midi) < 1.65
      ) {
        voiced = true
        break
      }
    }
    if (!voiced) continue

    const prev = notes[i - 1]
    const connected = prev?.end === note.start
    let at = start
    while (at < Math.min(edge, start + 2)) {
      const k = modelIndex(at)
      const clear = detected[k + 1]! > 0.58 && Math.abs(detected[k]! - note.midi) < 0.66
      const arrived = clear || Math.abs(pitch[at]! - note.midi) < 0.55
      if (
        level(at) > peak * 0.19 &&
        ((!connected && detected[k + 1]! > 0.6) || (prev?.midi !== note.midi && arrived))
      )
        break
      at++
    }
    if (at === start || end - at < 9) continue
    note.start = at / 100
    if (connected) prev.end = note.start
  }
}

// 分轨里常留下上一字的混响。重复按键需要新的发声，不能让衰减的尾音
// 触发一次琴槌，也不能让它把下一字提前到气口里。
export function clearEchoes(notes: Onset[], levels: Float32Array, detected: Float32Array) {
  return notes.filter((n, i) => {
    const previous = notes[i - 1]
    if (!previous || n.start - previous.end > 0.3) return true
    const delayed = n.start - previous.end > 0.08
    const next = notes[i + 1]
    // 较长气口里的同音残响，有时只在下一字起音前短暂露出。
    // 仅复核紧贴强起音的同键弱音，独立弱起和远处的休止不动。
    if (
      delayed &&
      (n.midi !== previous.midi ||
        !next ||
        next.midi === n.midi ||
        next.start - n.end > 0.02 ||
        n.end - n.start > 0.18)
    )
      return true
    const start = Math.round(n.start * 100),
      end = Math.round(n.end * 100)
    if (start <= 0 || end <= start || end > levels.length || (delayed && end === levels.length))
      return true
    const past = Math.max(...levels.subarray(Math.max(0, start - 45), start))
    if (!past || Math.max(...levels.subarray(start, start + 6)) > past * 0.42) return true
    const high = Math.max(...levels.subarray(start, end))
    let clear = 0
    for (let j = start; j < end; j++) {
      const k = 2 * Math.round((j * 10 + 5) / 16)
      if (detected[k + 1]! > 0.62 && Math.abs(detected[k]! - n.midi) < 1) clear++
    }
    if (clear >= 3) return true
    if (delayed) {
      // 最后一帧可能已含下一字。两边都有明显更强的声音才舍去残响。
      const following = Math.max(...levels.subarray(end, end + 12))
      const body = Math.max(...levels.subarray(start, Math.max(start + 1, end - 1)))
      return body >= Math.min(past, following) * 0.23
    }
    const average =
      levels.subarray(start, end).reduce((sum, value) => sum + value, 0) / (end - start)
    if (end - start <= 24 && high < past * 0.42 && average < past * 0.2) return false
    if (n.midi !== previous.midi || high < past * 0.5) return true
    let at = start
    while (at < end && levels[at]! < high * 0.3) at++
    if (at - start >= 9 && end - at >= 12) n.start = at / 100
    return true
  })
}

// 演唱通常在拍前起辅音，在拍上进入元音。根据附近约两小节的发音估计偏移，
// 只在确实反复出现同一种细分节奏时收拢相邻按键，保留弱起、自由速度和快速装饰。
export function settleRhythm(notes: Onset[], bpm: number, pitch?: Float32Array) {
  const step = 30 / bpm
  const angle = (2 * Math.PI) / step
  const times = notes.map((n, i) => {
    const previous = notes[i - 1]
    const next = notes[i + 1]
    if (!previous || !next || n.start - previous.end >= step || n.end - n.start < 0.085)
      return n.start
    let x = 0,
      y = 0,
      total = 0
    for (let j = Math.max(0, i - 10); j <= Math.min(i + 10, notes.length - 1); j++) {
      const other = notes[j]!
      const distance = Math.abs(other.start - n.start) / step
      if (i === j || distance > 12 || other.end - other.start < 0.11) continue
      const weight = 1 - distance / 24
      x += weight * Math.cos(other.start * angle)
      y += weight * Math.sin(other.start * angle)
      total += weight
    }
    const certainty = Math.hypot(x, y) / total
    if (total < 5 || certainty < 0.38) return n.start
    const origin = Math.atan2(y, x) / angle
    const tick = (t: number) => Math.round((t - origin) / step)
    const position = tick(n.start)
    const shift = origin + position * step - n.start
    if (
      Math.abs(shift) > step * 0.39 ||
      position <= tick(previous.start) ||
      position >= tick(next.start)
    )
      return n.start
    const adjust = Math.max(-0.04, Math.min(0.04, shift * Math.min(0.74, certainty)))
    return Math.round((n.start + adjust) * 100) / 100
  })
  for (let i = 1; i < notes.length; i++) {
    const prev = notes[i - 1]!
    const n = notes[i]!
    let at = times[i]!
    // 同音咬字可随局部拍点微调，换音处不能把相邻的稳定元音拨给另一键。
    if (pitch && n.midi !== prev.midi && at !== n.start) {
      const key = at > n.start ? n.midi : prev.midi
      const from = Math.round(Math.min(n.start, at) * 100)
      const to = Math.round(Math.max(n.start, at) * 100)
      if (pitch.subarray(from, to).some((value) => Math.abs(value - key) < 0.48)) at = n.start
    }
    if (at === n.start || at < prev.start + 0.075 || at > n.end - 0.065) continue
    if (n.start - prev.end <= 0.055) prev.end = at
    n.start = at
  }
  // 短倚音借一点后一个长音的时间。维持音组的总拍长，不挤压连续跑动。
  for (let i = 0; i < notes.length - 1; i++) {
    const n = notes[i]!
    const next = notes[i + 1]!
    const interval = next.start - n.start
    if (
      interval >= 0.105 ||
      interval > step / 2 ||
      next.start - n.end > 0.02 ||
      next.end - next.start < 0.14 ||
      n.start - (notes[i - 1]?.end ?? 0) < 0.12
    )
      continue
    const at = Math.round((next.start + Math.min(0.03, 0.11 - interval)) * 100) / 100
    n.end = next.start = at
  }
}

// 相同节奏与音高走向会在另一句里重现。只把相似句用作候选，当前分轨也必须
// 有独立、稳定的元音峰。伴唱和乐器过门不能仅因前面唱过就补入琴键。
export function restorePhrases(
  notes: Onset[],
  bpm: number,
  pcm: Float32Array,
  levels: Float32Array,
  pitch: Float32Array,
) {
  if (notes.length < 24) return notes
  const step = 30 / bpm
  const angle = (2 * Math.PI) / step
  let x = 0,
    y = 0
  for (const n of notes) {
    x += Math.cos(n.start * angle)
    y += Math.sin(n.start * angle)
  }
  if (Math.hypot(x, y) < 0.36 * notes.length) return notes
  const origin = Math.atan2(y, x) / angle
  const tick = (t: number) => Math.round((t - origin) / step)
  const events = new Map<number, Onset>()
  for (const n of notes) {
    const k = tick(n.start)
    const prev = events.get(k)
    if (!prev || n.end - n.start > prev.end - prev.start) events.set(k, n)
  }
  function candidate(k: number) {
    let best = 0,
      key = 0
    for (const [j, other] of events) {
      if (Math.abs(k - j) < 8 || (j - k) % 4 || other.end - other.start < 0.095) continue
      let match = 0,
        total = 0
      for (let i = -9; i <= 9; i++) {
        if (!i) continue
        const a = events.get(k + i)
        const b = events.get(j + i)
        if (a || b) total++
        if (a && b && a.midi === b.midi) match++
      }
      const score = match - 0.4 * (total - match)
      if (match >= 7 && match > total * 0.56 && score > best) {
        best = score
        key = other.midi
      }
    }
    return key
  }
  const output: Onset[] = []
  for (const [index, n] of notes.entries()) {
    output.push(n)
    const next = notes[index + 1]
    if (!next || next.start - n.end < step * 0.75 || next.start - n.end > step * 3) continue
    for (let k = tick(n.end); k < tick(next.start); k++) {
      const at = origin + k * step
      if (events.has(k) || at < n.end - 0.02 || next.start - at < step * 0.7) continue
      const key = candidate(k)
      if (key < 39 || key > 83) continue
      const from = Math.round(Math.max(output.at(-1)!.end, at - 0.025) * 100)
      const to = Math.round(Math.min(next.start, at + step * 0.82) * 100)
      let length = 0,
        longest = 0,
        end = 0
      for (let i = from; i < to; i++) {
        const value = levels[i]! >= 0.018 ? peak(pcm, i, key - 2, key + 2, 0.29) : 0
        length = Math.abs(value - key) <= 0.75 ? length + 1 : 0
        if (length > longest) {
          longest = length
          end = i + 1
        }
      }
      if (longest < 3 || end - longest > from + 9) continue
      if (longest === 3 && levels[end - 2]! < 0.065) continue
      const start = Math.max(from, end - longest - 2)
      const stop = Math.min(to, Math.max(start + 11, end + 2))
      if (stop - start < 9) continue
      output.push({ start: start / 100, end: stop / 100, midi: key })
      for (let i = end - longest; i < end; i++) pitch[i] = key
    }
  }
  return output
}
