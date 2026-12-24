import type { Onset } from './pitch'

type Attack = (frame: number, key: number) => number

// 多音模型按 256 / 22050 秒取样，连续基频按 16 ms 取样。
// 只在同音出现明确起音峰时检查音量凹口，避免把每次揉弦都当成换弓。
export function renewedTone(
  t: number,
  k: number,
  hop: number,
  read: Attack,
  rms: Float32Array,
  detected: Float32Array,
) {
  const attack = read(t, k)
  for (let j = -4; j <= 4; j++) if (read(t + j, k) > attack) return false
  const dip = Math.min(...rms.subarray(t - 4, t + 2))
  const leading = Math.max(...rms.subarray(t - 6, t - 3)),
    following = Math.max(...rms.subarray(t + 2, t + 7))
  if (dip >= Math.min(leading, following) * 0.7 || dip >= Math.max(leading, following) * 0.6)
    return false
  const stable = (first: number, last: number, tolerance: number, confidence: number) => {
    let count = 0
    for (let i = first; i <= last; i++) {
      const at = 2 * Math.round(((t + i) * hop) / 0.016)
      if (Math.abs(detected[at]! - (k + 21)) < tolerance && detected[at + 1]! > confidence) count++
    }
    return count
  }
  // 换弓前的轻微滑动可以离键稍远，换弓后要确认回到了同一音高。
  return stable(-10, -5, 0.78, 0.4) >= 2 && stable(2, 6, 0.55, 0.55) >= 3
}

// 连弓或连吹中的短音可能只差半音。前一个音在全曲中经常独立站稳、
// 两次起音清楚且短音自身稳定时，保留两次落键。滑入经过的临时音仍然合并。
export function semitoneSteps(notes: Onset[], hop: number, read: Attack, detected: Float32Array) {
  const repeated = new Uint32Array(109)
  for (const n of notes) if (n.end - n.start >= 0.21) repeated[n.midi]!++
  function peak(n: Onset) {
    const t = Math.round(n.start / hop) + 2,
      k = n.midi - 21
    return Math.max(read(t - 1, k), read(t, k), read(t + 1, k))
  }
  return (n: Onset, next: Onset) => {
    if (n.end - n.start < 0.1 || repeated[n.midi]! < Math.max(3, repeated[next.midi]! * 0.25))
      return false
    if (!(peak(n) >= 0.65 && peak(next) >= 0.38)) return false
    let stable = 0
    for (let i = Math.round(n.start / 0.016); i < Math.round(n.end / 0.016); i++) {
      if (Math.abs(detected[2 * i]! - n.midi) < 0.48 && detected[2 * i + 1]! > 0.55) stable++
    }
    return stable >= 4
  }
}

// 短同音贴着下一键时，两键的起音峰可能来自同一次换弓或换气。
// 新音需先站稳，再看旧键的重击时刻是否已经向新键转移。
export function bowChange(
  oldKey: number,
  key: number,
  repeat: number,
  onset: number,
  boundary: number,
  hop: number,
  read: Attack,
  detected: Float32Array,
) {
  const pitch = (t: number) => {
    const j = 2 * Math.round((t * hop) / 0.016)
    return detected[j + 1]! > 0.5 ? detected[j]! : NaN
  }
  let stable = 0
  for (let i = boundary; i < boundary + 10; i++) if (Math.abs(pitch(i) - key) < 0.7) stable++
  if (stable < 5) return
  const direction = Math.sign(key - oldKey)
  let moving = 0,
    attack = 0
  for (let t = repeat - 1; t <= repeat + 2; t++) {
    const distance = (pitch(t) - oldKey) * direction
    if (distance > 0.6 && distance < Math.abs(key - oldKey) + 0.4) moving++
    attack = Math.max(attack, read(t, key - 21))
  }
  if (moving >= 3 && attack >= 0.55) return Math.min(onset, repeat)
  // 旧音仍清晰，但提前搜索的峰挤掉了新键。退回实际转音附近再交接。
  if (onset - repeat < 4) return Math.max(onset, boundary - 2)
}
