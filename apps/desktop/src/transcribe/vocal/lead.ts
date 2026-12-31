import type { Onset } from '../pitch/pitch'
import { peak, traceLead } from '../layers/unison'

// 前一音的滑尾有时被连在下一音开头，导致先敲键，后发声。必须先有一轮
// 明显收音，再找到本键的清晰元音才移动。连续的滑音和弱起保持原位。
export function vocalAttack(
  note: Onset,
  pitch: Float32Array,
  levels: Float32Array,
  confidence: (i: number) => number,
) {
  const start = Math.round(note.start * 100)
  const end = Math.round(note.end * 100)
  if (end - start < 22) return
  // 气声或伴唱有时在主音之前形成一段离得很远的基频。原唱在滑入，
  // 钢琴却会直接敲到终点。等滑入接近主音再落键，并给字头留 30 ms。
  let far = 0
  for (let i = start; i < Math.min(start + 22, end - 7); i++) {
    if (!pitch[i]) continue
    const delta = Math.abs(pitch[i]! - note.midi)
    if (delta > 3.5) far++
    if (delta > 1.2) continue
    if (
      far >= 8 &&
      pitch.subarray(i, i + 8).filter((v) => Math.abs(v - note.midi) < 1.2).length >= 6
    ) {
      note.start = (i - 3) / 100
      return
    }
    break
  }
  for (let i = start; i < Math.min(start + 20, end - 7); i++) {
    if (Math.abs(pitch[i]! - note.midi) >= 1.6 || confidence(i) <= 0.51) continue
    if (i - start < 6 || confidence(i) <= 0.58) return
    const quiet = Math.min(...levels.subarray(start, i))
    const loud = Math.max(...levels.subarray(i, i + 8))
    if (levels[start]! > quiet * 2.1 && loud > Math.max(0.045, quiet * 2.6)) note.start = i / 100
    return
  }
}

// 模型每 16 ms 返回一组 MIDI 音高、置信度。对齐 10 ms 的响度帧；
// 清辅音或和声造成不确定时用周期检测补证，不能拿相隔八度的两个估计做平均。
export function leadPitch(
  pcm: Float32Array,
  detected: Float32Array,
  periodic: Float32Array,
  levels: Float32Array,
  floor: number,
) {
  const raw = new Float32Array(periodic.length)
  const confidence = new Float32Array(raw.length)
  for (let i = 0; i < raw.length; i++) {
    if (levels[i]! < floor) continue
    const frame = (i * 10 + 5) / 16
    const k = Math.round(frame) * 2
    const m = detected[k] ?? 0
    const q = detected[k + 1] ?? 0
    const next = frame * 2 < k ? k - 2 : k + 2
    const delta = (detected[next] ?? 0) - m
    const smooth = Math.abs(delta) < 1.6 && (detected[next + 1] ?? 0) > 0.3
    const pitch = smooth ? m + delta * Math.abs(frame - k / 2) : m
    const yin = periodic[i]!
    const agree = Math.abs(pitch - yin) < 0.6
    if (pitch >= 35.5 && pitch < 88.5 && (q >= 0.36 || (agree && q > 0.12))) {
      raw[i] = agree ? 0.62 * pitch + 0.38 * yin : pitch
      confidence[i] = agree ? Math.max(q, 0.65) : q
    } else if (yin && levels[i]! >= floor * 1.6) {
      raw[i] = yin
      confidence[i] = 0.25
    }
  }
  // 短时串入的伴唱与主唱音域不同。用前后稳定帧跨过极短的串音；
  // 真正持续的八度跳进在局部也能形成稳定中心，保留它的原调。
  const tracked = traceLead(pcm, raw, confidence, periodic)
  const result = tracked.slice()
  for (let i = 0; i < raw.length; i++) {
    if (!tracked[i]) continue
    const nearby: number[] = []
    for (let j = Math.max(0, i - 8); j <= Math.min(raw.length - 1, i + 8); j++)
      if (confidence[j]! > 0.4) nearby.push(tracked[j]!)
    if (!nearby.length) {
      if (confidence[i]! < 0.4) result[i] = 0
      continue
    }
    nearby.sort((a, b) => a - b)
    const median = nearby[nearby.length >> 1]!
    if (
      Math.abs(tracked[i]! - median) > (confidence[i]! < 0.5 ? 3 : 7) &&
      nearby.filter((n) => Math.abs(n - tracked[i]!) < 1.5).length < 4
    )
      result[i] = 0
  }
  return result
}

// 以已经确定的音为锚点，找回气声或辅音之下偏弱的基音。只延长原来的字头，
// 不把这些低置信度帧拿去重新分音，也不跨过真正的停顿。
export function attachStarts(
  notes: Onset[],
  pcm: Float32Array,
  pitch: Float32Array,
  levels: Float32Array,
  floor: number,
) {
  for (const [i, n] of notes.entries()) {
    if (n.start - (notes[i - 1]?.end ?? 0) < 0.2) continue
    const start = Math.round(n.start * 100)
    const left = Math.max(0, start - 15)
    let count = 0,
      head = start
    for (let j = start - 1; j >= left && levels[j]! > floor * 1.25; j--) {
      const value = peak(pcm, j, Math.max(36, n.midi - 3), Math.min(87, n.midi + 3), 0.12)
      if (!value || Math.abs(value - n.midi) > 2.5) continue
      count++
      head = j
    }
    if (count < 3) continue
    n.start = head / 100
    for (let j = head; j < start; j++) {
      const value = peak(pcm, j, Math.max(36, n.midi - 3), Math.min(87, n.midi + 3), 0.12)
      pitch[j] = value && Math.abs(value - n.midi) < 2.5 ? value : 0
    }
  }
}
