import { coherence } from './coherence.ts'
import { sampleRate, tick } from '../../input.ts'
import { unit, type Lane } from '../channel.ts'
import { spectralChange, cycles, type Continuity } from './shape.ts'

// 每 2 ms 看一个居中的 10 ms 窗。比主时间轴更密，避免只因文件起点
// 相差几毫秒，就把两次很近的起声平均成一次。
const step = 2
const radius = Math.round(sampleRate * 0.005)
const center = (i: number) => Math.round((i * step * sampleRate) / 1000)

function energy(pcm: Int16Array) {
  const n = Math.ceil((pcm.length * 1000) / (step * sampleRate))
  const db = new Float32Array(n)
  let left = 0,
    right = 0,
    sum = 0
  for (let i = 0; i < n; i++) {
    const mid = center(i)
    while (right < Math.min(pcm.length, mid + radius)) sum += pcm[right++]! ** 2
    while (left < Math.max(0, mid - radius)) sum -= pcm[left++]! ** 2
    db[i] = 10 * Math.log10(1e-10 + sum / ((right - left) * 32768 ** 2))
  }
  return db
}

type Valley = {
  sample: number
  width: number
  change: number
  byKey: Map<number, Continuity & { stable: number }>
}
type Opening = { depth: number; valley: Valley }

function nearby(db: Float32Array, i: number) {
  for (let j = 1; j <= 15; j++) if (db[i + j]! < db[i]! || db[i - j]! < db[i]!) return false
  return true
}

export function openings(lane: Lane, signal?: AbortSignal) {
  const out = Array<Opening | undefined>(lane.points.length)
  const db = energy(lane.pcm)
  for (let i = 40; i + 40 < db.length; i++) {
    if (i % 2048 === 0) signal?.throwIfAborted()
    const low = db[i]!
    if (db[i - 1]! <= low || db[i + 1]! < low) continue
    let left = -100,
      right = -100
    for (let j = 14; j < 40; j++) {
      left = Math.max(left, db[i - j]!)
      right = Math.max(right, db[i + j]!)
    }
    const peak = Math.min(left, right)
    const depth = peak - low
    if (depth <= 4 || peak < lane.reference - 28 || !nearby(db, i)) continue
    let count = 0
    for (let j = i - 17; j <= i + 17; j++) if (db[j]! < peak - 8) count++
    let resume = i
    while (resume < i + 32 && db[resume]! < low + 0.46 * depth) resume++
    const at = Math.round((resume * step) / tick)
    const valley: Valley = {
      sample: center(i),
      width: count * step,
      change: spectralChange(lane.pcm, center(i)),
      byKey: new Map(),
    }
    // 低谷可能很深，但结束时刻只有一个。前后 30 ms 留给解码器与字头对齐。
    for (let j = Math.max(0, at - 3); j <= Math.min(out.length - 1, at + 3); j++) {
      const local = depth * (1 - 0.18 * Math.abs(at - j))
      if (local > (out[j]?.depth ?? 4)) out[j] = { depth: local, valley }
    }
  }
  return out
}

function side(lane: Lane, from: number, keyIndex: number) {
  let clear = 0,
    same = 0
  for (let j = from; j < from + 8; j++) {
    const q = lane.points[j]
    if (!q) continue
    same += q.pitch[keyIndex]! * q.loud
    clear += q.confidence * q.loud
  }
  return { same: same / 8, clear: clear / 8 }
}

// 只为一条转换提供证据。没有前后同键的稳定支撑，哪怕新字很明显，
// 也只能为换键提供起音时机，不能把它算成相同键的第二次触发。
export function openingEdge(
  lane: Lane,
  event: Opening,
  i: number,
  keyIndex: number,
  repeat: number,
) {
  const { depth, valley } = event
  const left = side(lane, i - 10, keyIndex),
    right = side(lane, i + 2, keyIndex)
  const same = unit((Math.min(left.same, right.same) - 0.34) / 0.43)
  const voiced = unit((Math.min(left.clear, right.clear) - 0.4) / 0.35)
  let cycle = valley.byKey.get(keyIndex)
  if (!cycle) {
    const info = cycles(lane.pcm, valley.sample, keyIndex)
    const stable =
      valley.width <= 22 && (info.breaking > 0.2 || valley.change > 0.3)
        ? coherence(lane.pcm, valley.sample, keyIndex)
        : 0
    cycle = { ...info, stable }
    valley.byKey.set(keyIndex, cycle)
  }
  // 路径一，短时闭合破坏了周期，前后又都恢复了歌声。宽换气交给休止路径。
  const closed = unit((depth - 10) / 7.5) * cycle.breaking * unit((44 - valley.width) / 12)
  // 路径二，发声连贯但元音的频谱形状突变。单独的能量低谷不够。
  const vowel = 0.94 * valley.change * unit((depth - 3) / 5) * unit((32 - valley.width) / 10)
  // 短时丢样可能同时扰乱局部频谱和相邻周期。用两侧较远样本复核，
  // 只削弱低谷带来的额外支持，独立的字头证据仍然有效。
  const attack = Math.max(closed, vowel) * (1 - cycle.stable)
  const sustain = cycle.continuous * (1 - valley.change) * same
  return {
    onset: 0.95 * attack,
    repeat: Math.max(0.97 * attack * same * voiced, repeat * (1 - 0.33 * sustain)),
  }
}
