import type { Phrasing } from '../../../src/library/phrasing'
import { position } from './focus.ts'
import { frame, type Voice } from './frames.ts'

// 对齐时保留了两键之间的整毫秒间隔。若两侧以及间隔里都持续有
// 同一个元音，只把上一音延至下一起声，不删除下一次落键，不越过气口。
export function sustain(v: Voice, notes: Phrasing) {
  for (let i = 1; i < notes.length; i++) {
    const n = notes[i]!,
      prev = notes[i - 1]!
    const gap = n[0] - prev[1]
    if (gap < 1 || gap > 65) continue
    const a = prev[1] - 20,
      b = n[0] + 10
    const level = v.range(a, b)
    if (level.low < Math.max(v.floor + 4, level.high - 8)) continue
    let fit = 0
    for (let k = frame(a); k < frame(b); k++)
      if (v.confidence[k]! >= 0.55 && Math.abs(v.pitch[k]! - prev[2]) < 0.65) fit++
    if (fit >= 0.85 * (frame(b) - frame(a))) prev[1] = n[0]
  }
}

export function inserted(v: Voice, start: number, end: number, key: number): Phrasing[number] {
  const high = v.range(start, end).high
  const velocity = Math.round(19 + 167 * 10 ** ((high - 3) / 40))
  return [start, end, key, Math.max(25, Math.min(112, velocity))]
}

// 连唱时没有新的辅音。两边各有一段唱稳的音高且交接很快，说明
// 初稿吞掉了换音。缓慢滑音、短颤动、衰减尾音以及声部冲突不拆开。
export function steps(v: Voice, notes: Phrasing) {
  function plateau(at: number, direction: number, key: number, semitone: boolean) {
    let stable = 0
    // 半音更容易和颤音混淆。要求近端快速跨过中线，远端各自保持近 160 ms。
    const limit = semitone ? 38 : 27
    const tolerance = semitone ? 0.2 : 0.41
    for (let j = 4; j <= limit; ++j) {
      const p = at + j * direction
      if (v.confidence[p]! >= 0.55 && Math.abs(v.pitch[p]! - key) <= tolerance) stable++
    }
    return stable >= (semitone ? 32 : 21)
  }
  for (let i = 0; i < notes.length; ++i) {
    const n = notes[i]!
    const [a, b, old] = n
    if (b - a < 310) continue
    for (let t = frame(a + 150); t < frame(b - 150); ++t) {
      const low = Math.round(v.pitch[t - 12]!),
        high = Math.round(v.pitch[t + 12]!)
      const step = Math.abs(high - low)
      if (!step || step > 7 || (low !== old && high !== old) || !low || !high) continue
      if (step === 1 && (t * 5 - a < 200 || b - t * 5 < 200)) continue
      if (!plateau(t, -1, low, step === 1) || !plateau(t, 1, high, step === 1)) continue
      let mid = -1
      for (let d = t - 4; d <= t + 7; d++) {
        const f = v.pitch[d]!
        if (v.confidence[d]! > 0.45 && Math.abs(f - high) < Math.abs(f - low)) {
          mid = d
          break
        }
      }
      if (mid < 0) continue
      if (
        step === 1 &&
        (Math.abs(v.pitch[mid - 5]! - low) > 0.22 || Math.abs(v.pitch[mid + 5]! - high) > 0.22)
      )
        continue
      const at = mid * 5
      const l = v.range(at - 130, at - 15),
        r = v.range(at + 15, at + 130)
      if (v.range(at - 25, at + 25).low < v.floor) continue
      if (r.high < Math.max(v.floor + 9, l.high - 9) || l.high < v.floor + 8) continue
      if (
        v.direct &&
        (position(v.direct, at - 135, at, low).fit < 80 ||
          position(v.direct, at, at + 135, high).fit < 80)
      )
        continue
      if (
        v.center(a, at, low).near < (at - a) * 0.58 ||
        v.center(at, b, high).near < Math.min(160, (b - at) * 0.58)
      )
        continue
      n[1] = at
      n[2] = low
      notes.splice(i + 1, 0, inserted(v, at, b, high))
      break
    }
  }
}
