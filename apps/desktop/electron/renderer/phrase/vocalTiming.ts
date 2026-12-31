import { noteGap, type DemoEvent } from '../../../src/library/score/phrasing'
import { sustainedTones } from '../../host/bridge'
import type { Tone } from '../../../src/piano/tones/timbres'

type Played = DemoEvent & { recordedStart?: number }
export function expressionOffset(note: Played) {
  return note.start - (note.recordedStart ?? note.start)
}

type Point = { ms: number; progress: number }

// 把下一音映射为 1，上一音映射为 0。只在两端都有足够的元音、
// 且中间真的经过两键之间时，才用越过中点的时间。单帧跳音和直切都不算。
function crossing(left: DemoEvent, right: DemoEvent) {
  const interval = right.midi - left.midi
  if (
    !interval ||
    Math.abs(interval) > 7 ||
    noteGap(left, right) !== 0 ||
    Math.min(left.seconds, right.seconds) < 0.1 ||
    (left.expression?.pianoDipDb ?? 0) > 6
  )
    return
  const frames: Point[] = []
  for (const note of [left, right]) {
    const c = note.expression
    if (!c?.brightness || c.backingDb === undefined || c.step > 0.02) return
    const hop = c.step * 1000
    const origin = note === left ? -note.seconds * 1000 : 0
    for (let i = Math.max(0, Math.floor((-120 - origin) / hop)); i < c.cents.length; i++) {
      const ms = origin + (i + 0.5) * hop
      if (ms > 120) break
      if (c.levels[i]! < 0.38) continue
      frames.push({ ms, progress: (note.midi - left.midi + c.cents[i]! / 100) / interval })
    }
  }
  function stable(time: number, side: number) {
    let count = 0,
      support = 0
    for (const p of frames) {
      const distance = side * (p.ms - time)
      // 只有一帧越过中点、紧跟着又退回的情况没有真的换音。
      if (distance > 0 && distance < 20 && (p.progress - 0.5) * side < -0.15) return false
      if (distance < 20 || distance > 95) continue
      ++count
      if (Math.abs(p.progress - (side > 0 ? 1 : 0)) < 0.32) ++support
    }
    return support >= 3 && support * 2 > count
  }
  let center: { ms: number; confidence: number } | undefined
  for (let i = 1; i < frames.length; ++i) {
    const a = frames[i - 1]!,
      b = frames[i]!
    if (
      a.progress >= 0.5 ||
      b.progress < 0.5 ||
      b.ms - a.ms > 20.001 ||
      b.progress - a.progress > 0.82
    )
      continue
    const ms = a.ms + ((b.ms - a.ms) * (0.5 - a.progress)) / (b.progress - a.progress)
    if (Math.abs(ms) > 75 || !stable(ms, -1) || !stable(ms, 1)) continue
    if (center !== undefined) return
    // 两帧之间就越过半个以上音程时，跨越的实际时刻不够明确。
    // 接近原交界时也留出测量余量，不追逐几毫秒的抖动。
    const confidence = Math.min(
      0.36 / (b.progress - a.progress),
      0.86 + 0.14 * Math.min(1, Math.abs(ms) / 16),
    )
    center = { ms, confidence }
  }
  return center
}

// 在调度之前一次性确定真实演奏的时间线。相邻音共用同一个边界，
// 暂停、定位和变速也用它。曲谱本身、按键、显式休止和乐句首尾均保持原样。
export function vocalTiming(track: DemoEvent[], tone: Tone, speed: number) {
  let result: Played[] | undefined
  // 金属敲击的余音很长，低谷也比琴槌浅。按稳定段的交接时间处理。
  const overlap =
    tone === 'vibraphone' ? 20 : tone === 'box' ? 14 : sustainedTones.has(tone) ? 16 : 0
  for (let i = 1; i < track.length; i++) {
    const left = track[i - 1]!,
      right = track[i]!
    const center = crossing(left, right)
    if (center === undefined) continue
    // 原唱曲线与实际录音帧中心约差 2 ms。交接在听到两音等响时完成。
    // 弓弦、管乐以约 32 ms 做等功率交接。琴槌交接比较快，前音
    // 原本就收得轻时再减小提前量。每侧最多借用较短一音的 22%。
    const dip = left.expression?.pianoDipDb ?? 2
    const attack = (overlap || 8 * Math.max(0, 1 - dip / 6)) * speed
    const limit = Math.min(45, Math.floor(Math.min(left.seconds, right.seconds) * 220))
    const ms = Math.max(
      -limit,
      Math.min(limit, Math.round((center.ms + 2 - attack) * center.confidence)),
    )
    if (Math.abs(ms) < 2) continue
    result ??= track.slice()
    const prev = result[i - 1]!
    const start = right.start + ms / 1000
    result[i - 1] = { ...prev, seconds: start - prev.start }
    result[i] = { ...right, recordedStart: right.start, start, seconds: right.seconds - ms / 1000 }
  }
  return result ?? track
}
