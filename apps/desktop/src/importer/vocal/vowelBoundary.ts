import { readExpression, type Expression } from '../../library/score/expression'
import type { Phrasing } from '../../library/score/phrasing'

// 连读时两字之间可能没有静音。只在短音夹着长音处检查一个预期的拍点，
// 把元音音色的持续改变与单纯的渐强、换气、颤音区分开。
const sample = (ms: number) => Math.round(ms * 22.05)

function transitions(audio: DataView, target: number) {
  // ±70 ms 搜索范围，两侧各看 80 ms。每三点取平均，再用一、二阶差分的
  // 相对能量衡量中高频。只缓存这一小段的 5 ms 统计量。
  const center = Math.round(target / 5)
  const sums = [0],
    slopes = [0],
    bends = [0]
  let x = 0,
    y = 0,
    a = 0,
    b = 0,
    c = 0
  let i = Math.floor((center - 33) * 36.75)
  if (i < 0 || (center + 33) * 36.75 * 6 > audio.byteLength) return []
  for (let tick = -32; tick <= 33; tick++) {
    const end = Math.floor((center + tick) * 36.75)
    for (; i < end; i++) {
      const j = i * 6
      const s =
        (audio.getInt16(j, true) + audio.getInt16(j + 2, true) + audio.getInt16(j + 4, true)) /
        98304
      a += s * s
      b += (s - x) ** 2
      c += (s - 2 * x + y) ** 2
      y = x
      x = s
    }
    sums.push(a)
    slopes.push(b)
    bends.push(c)
  }
  return Array.from({ length: 61 }, (_, j) => {
    const db = (v: number[]) => 10 * Math.log10(1e-11 + (v[j + 6]! - v[j]!) / 220.5)
    const level = db(sums)
    return { at: (center - 30 + j) * 5, level, mid: db(slopes) - level, high: db(bends) - level }
  })
}

function boundary(audio: DataView, start: number, end: number, target: number) {
  const frames = transitions(audio, target)
  function side(from: number) {
    let level = 0,
      mid = 0,
      high = 0,
      square = 0
    for (let i = from; i < from + 12; i++) {
      const f = frames[i]!
      level += f.level
      mid += f.mid
      high += f.high
      square += f.high ** 2
    }
    return {
      level: level / 12,
      mid: mid / 12,
      high: high / 12,
      spread: Math.sqrt(Math.max(0, square / 12 - (high / 12) ** 2)),
    }
  }
  let best = 10,
    time: number | undefined
  for (let j = 16; j + 16 < frames.length; j++) {
    const { at } = frames[j]!
    if (at - start < 120 || end - at < 110) continue
    const a = side(j - 16),
      b = side(j + 4)
    const high = b.high - a.high,
      mid = b.mid - a.mid
    const score = high + mid - 0.67 * (a.spread + b.spread) - 0.056 * Math.abs(at - target)
    if (score < best || high < 6.5 || mid < 4 || b.high > 4.3 || Math.abs(a.level - b.level) > 4)
      continue
    let valley = Infinity
    for (let k = j - 5; k <= j + 5; k++) valley = Math.min(valley, frames[k]!.level)
    const quiet = Math.min(a.level, b.level)
    if (quiet < -36 || quiet - valley > 5) continue
    best = score
    time = at
  }
  return time
}

// 两边都要在原始人声中找到与曲线相符的周期。防止单侧齿音、叠唱的
// 另一声部或分轨残留在这一步变成新琴键。
function voiced(audio: DataView, start: number, end: number, key: number, repeated: boolean) {
  const first = sample(start),
    last = sample(end)
  const period = 22050 / (440 * 2 ** ((key - 69) / 12))
  const correlation = (lag: number) => {
    let a = 0,
      b = 0,
      cross = 0
    for (let i = first + lag; i < last; i++) {
      const x = audio.getInt16(i * 2, true),
        y = audio.getInt16((i - lag) * 2, true)
      a += x * x
      b += y * y
      cross += x * y
    }
    return cross / (Math.sqrt(a * b) || 1)
  }
  // 高八度和五度上方的谐波在整周期也会出现峰值。若短周期同样
  // 明显，就不能据此证明较低的音高。另一个声部进入时慎补同键。
  const peak = (p: number) => {
    let best = 0
    for (let lag = Math.round(p * 0.965); lag <= Math.round(p * 1.035); lag++)
      best = Math.max(best, correlation(lag))
    return best
  }
  const strength = peak(period)
  return (
    strength > (repeated ? 0.84 : 0.6) &&
    strength > Math.max(peak(period / 2), peak(period / 3), peak(period / 5)) + 0.16
  )
}

function keys(curve: Expression, frame: number, key: number, next: number) {
  const median = (v: number[]) => v.sort((a, b) => a - b)[Math.floor(v.length / 2)]!
  const color = curve.brightness!
  if (median(color.slice(frame + 2, frame + 8)) - median(color.slice(frame - 8, frame - 2)) < 8)
    return
  const a = median(curve.cents.slice(1, frame - 3)),
    b = median(curve.cents.slice(frame + 2, -2))
  if (Math.max(Math.abs(a), Math.abs(b)) < 85 && Math.abs(a - b) < 65) return [key, key] as const
  // 轻微滑动保留在原来的曲线上。明显的转音还要能顺接下一键。
  const first = key + Math.round(a / 100)
  const second = Math.abs((next - key) * 100 - b) <= 55 ? next : key + Math.round(b / 100)
  if (
    Math.abs(a - b) >= 170 &&
    Math.abs(a - b) <= 410 &&
    Math.abs(second - next) <= 2 &&
    Math.abs(first - key) <= 3 &&
    Math.abs(second - key) <= 3
  )
    return [first, second] as const
}

export function splitVowels(
  pcm: ArrayBuffer,
  notes: Phrasing,
  expression: unknown[],
  bpm: unknown,
) {
  if (typeof bpm !== 'number' || !(bpm >= 60 && bpm <= 220)) return { notes, curves: expression }
  const step = 30000 / bpm
  const audio = new DataView(pcm)
  const result: Phrasing = [],
    curves: unknown[] = []
  for (let i = 0; i < notes.length; i++) {
    const row = notes[i]!,
      [start, end, key, velocity] = row
    const left = notes[i - 1],
      right = notes[i + 1],
      duration = end - start
    result.push(row)
    curves.push(expression[i])
    if (
      !left ||
      !right ||
      key < 40 ||
      key > 78 ||
      start - left[1] > 65 ||
      right[0] - end > 65 ||
      duration < 1.66 * step ||
      duration > 3.35 * step ||
      start - left[0] > 1.57 * step ||
      right[1] - right[0] > 1.82 * step ||
      sample(end) * 2 > pcm.byteLength
    )
      continue
    const curve = readExpression(expression[i], duration)
    if (!curve?.brightness || curve.step !== 0.01) continue
    const target = duration < 2.42 * step ? (start + end) / 2 : right[0] - step
    const at = boundary(audio, start, end, target)
    if (!at) continue
    const frame = Math.round((at - start) / 10),
      time = start + 10 * frame
    const pitches = keys(curve, frame, key, right[2])
    if (!pitches) continue
    const repeated = pitches[0] === pitches[1]
    if (
      !voiced(audio, start + 10, time - 30, pitches[0], repeated) ||
      !voiced(audio, time + 25, end - 15, pitches[1], repeated)
    )
      continue
    const part = (midi: number, from: number, until?: number) => ({
      step: curve.step,
      backingDb: curve.backingDb,
      cents: curve.cents
        .slice(from, until)
        .map((c) => Math.max(-350, Math.min(350, c + (key - midi) * 100))),
      levels: curve.levels.slice(from, until),
      brightness: curve.brightness!.slice(from, until),
    })
    result.pop()
    curves.pop()
    result.push(
      // 同键先松开再落键。7 毫秒小于一个曲线采样间隔，旧版已复核谱也有抬指时间。
      [start, time - (repeated ? 7 : 0), pitches[0], velocity],
      [time, end, pitches[1], Math.max(1, velocity - 9)],
    )
    curves.push(
      {
        ...part(pitches[0], 0, frame),
        pianoDipDb: 0,
        pianoAccentDb: curve.pianoAccentDb,
        pianoJoinDb: curve.pianoJoinDb,
        pianoBalanceDb: curve.pianoBalanceDb,
      },
      { ...part(pitches[1], frame), pianoDipDb: curve.pianoDipDb, pianoDampDb: curve.pianoDampDb },
    )
  }
  return result.length > notes.length && result.length <= 8000
    ? { notes: result, curves }
    : { notes, curves: expression }
}
